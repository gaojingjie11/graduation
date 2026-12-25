"""Run the real Agent benchmark against two isolated loopback gateways."""

import argparse
from contextlib import ExitStack
import csv
from getpass import getpass
import json
import math
import os
from pathlib import Path
from secrets import token_hex
from statistics import mean, median
import subprocess
import sys
from time import monotonic, sleep
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[3]
HTTP = build_opener(ProxyHandler({}))
ENGINES = {
    "lattice_rcr_cpabe": (8192, 8194, 8195, "rcr.online:app", "rcr.signing:app"),
    "pairing_bsw07": (8292, 8294, 8295, "rcr.pairing_online:app", "rcr.pairing_signing:app"),
}
QUESTIONS = (
    ("single", "RHF-01", "用历史采样查询 RHF-01 2026-11-08 12:00 至 18:00（北京时间）的均热段温度，给出最大值和首次越限时刻并引用证据。",
     {"telemetry:RHF-01:2026-11-08"}),
    ("compare", "", "分别使用 2026-11-08 12:00 至 18:00（北京时间）的真实采样，对照 RHF-01 均热段温度和 IDF-01 风机转速的越限顺序，两台设备分别引用采样证据。",
     {"telemetry:RHF-01:2026-11-08", "telemetry:IDF-01:2026-11-08"}),
    ("knowledge", "", "请调用运维智能体检索 RHF-01 与 IDF-01 的《加热炉与烟气系统联锁排查》，给出两设备的联锁核查顺序并引用规程证据。这是独立规程查询，没有本轮采样证据，委派时将 evidenceIds 留空，不要引用设备目录。",
     {"knowledge:furnace-flue-interlock"}),
)
STAGES = ("totalMs", "keyIssueMs", "abeDecMs", "abeAlgoMs", "abeRpcMs", "aesDecMs",
          "storageMs", "mcpTransportMs", "llmMs", "otherMs", "cryptoShare", "toolCalls")


def request(port: int, path: str, token: str = "", payload: dict | None = None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    body = json.dumps(payload).encode() if payload is not None else None
    with HTTP.open(Request(f"http://127.0.0.1:{port}{path}", body, headers), timeout=12) as reply:
        data = json.load(reply)
    return data.get("data", data)


def wait_ready(port: int, path: str, process: subprocess.Popen) -> None:
    deadline = monotonic() + 25
    while process.poll() is None and monotonic() < deadline:
        try:
            if request(port, path)["status"] == "up":
                return
        except (URLError, TimeoutError):
            sleep(.3)
    raise RuntimeError(f"evaluation service on port {port} did not become healthy")


def stop(process: subprocess.Popen) -> None:
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def start_services(stack: ExitStack, client: Path, state_root: Path) -> None:
    handbook = ROOT / "agent-service/knowledge/03-l2-furnace-flue-interlock.md"
    for name, (gateway, reader, signer, reader_app, signer_app) in ENGINES.items():
        state = state_root / name
        state.mkdir(mode=0o700, parents=True, exist_ok=True)
        if state.stat().st_mode & 0o077:
            raise ValueError("evaluation directory must be private")
        for filename in ("rpc.token", "signer.token"):
            try:
                with os.fdopen(os.open(state / filename, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as token:
                    token.write(token_hex(32))
            except FileExistsError:
                pass
        env = {**os.environ, "THESIS_VAULT_STATE": str(state), "THESIS_EVAL_PROFILE": "1",
               "PYTHONNOUSERSITE": "1"}
        for port, app in ((signer, signer_app), (reader, reader_app)):
            logfile = stack.enter_context(os.fdopen(os.open(state / f"service-{port}.log",
                                                            os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "a"))
            proc = subprocess.Popen([sys.executable, "-m", "uvicorn", app, "--host", "127.0.0.1",
                                     "--port", str(port), "--no-access-log"], env=env,
                                    stdout=logfile, stderr=subprocess.STDOUT)
            stack.callback(stop, proc)
            wait_ready(port, "/healthz", proc)
        options = ["-evaluation-scheme", name, "-evaluation-state", str(state), "-port", str(gateway),
                   "-evaluation-reader", str(reader), "-evaluation-signer", str(signer)]
        logfile = stack.enter_context(os.fdopen(os.open(state / "gateway.log",
                                                        os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "a"))
        subprocess.run([client, *options, "-seed-phase1b", handbook], cwd=ROOT / "backend",
                       check=True, timeout=30, stdout=logfile, stderr=subprocess.STDOUT)
        proc = subprocess.Popen([client, *options], cwd=ROOT / "backend", stdout=logfile, stderr=subprocess.STDOUT)
        stack.callback(stop, proc)
        wait_ready(gateway, "/api/thesis/healthz", proc)


def run_case(token: str, engine: str, question: tuple, trial: int, reasoning: str) -> dict:
    case, device, prompt, expected = question
    row = {"series": "online", "variation": case, "scheme": engine, "trial": trial,
           "success": False, "status": "request_failed"}
    try:
        task = request(8093, "/api/agent/tasks", token, {
            "prompt": prompt, "deviceCode": device, "reasoningLevel": reasoning, "benchmarkScheme": engine,
        })
    except (URLError, TimeoutError) as error:
        return {**row, "error": str(error)}
    task_id = task["id"]
    task_path = f"/api/agent/tasks/{task_id}"
    deadline = monotonic() + 330
    try:
        while task["status"] in ("running", "cancelling") and monotonic() < deadline:
            sleep(.55)
            task = request(8093, task_path, token)
        if task["status"] in ("running", "cancelling"):
            request(8093, task_path + "/cancel", token, {})
        audit_query = urlencode({"taskId": task_id, "scope": "sandbox", "scheme": engine})
        audits = request(8092, "/api/thesis/audit-bench/audits?" + audit_query, token)["entries"]
    except (URLError, TimeoutError) as error:
        return {**row, "taskId": task_id, "error": str(error)}

    actual = {entry["resourceId"] for entry in audits if entry["decision"] == "ALLOW"}
    matches = all(any(resource == target or resource.startswith(target + "#") for resource in actual)
                  for target in expected)
    breakdown = task.get("timingBreakdown") or {}
    decaps = breakdown.get("abeDecMs", 0)
    duration = breakdown.get("totalMs", 0)
    return {**row, "taskId": task_id, "status": task["status"], "model": task["model"],
            "error": task.get("error", "") or ("未命中全部指定密文" if not matches else ""),
            "resources": sorted(actual), "success": task["status"] == "completed" and matches and decaps > 0,
            **breakdown,
            "abeAlgoMs": sum(item["timing"]["abeAlgoMs"] for item in audits),
            "abeRpcMs": sum(item["timing"]["abeRpcMs"] for item in audits),
            "cryptoShare": 100 * (decaps + breakdown.get("aesDecMs", 0)) / duration if duration else 0,
            "toolCalls": sum(event["type"] == "tool_start" for event in task.get("events", []))}


def provider_billing_failure(row: dict) -> bool:
    """Exclude provider billing and quota failures from completed trial slots."""
    if row.get("success"):
        return False
    if row.get("failureClass") in ("provider_billing", "provider_quota"):
        return True
    error = str(row.get("error") or "").casefold()
    return any(marker in error for marker in (
        "arrearage", "insufficient_quota", "free quota exhausted",
    ))


def summarize(rows: list[dict]) -> list[dict]:
    groups = []
    for case, *_ in QUESTIONS:
        for scheme in ENGINES:
            samples = [row for row in rows if row["variation"] == case and row["scheme"] == scheme]
            if not samples:
                continue
            usable = [row for row in samples if not provider_billing_failure(row)]
            good = [row for row in usable if row["success"]]
            metrics = {}
            for stage in STAGES:
                values = sorted(row[stage] for row in good if stage in row and (stage != "keyIssueMs" or row[stage] > 0))
                if values:
                    metrics[stage] = {"mean": mean(values), "p50": median(values),
                                      "p95": values[math.ceil(.95 * len(values)) - 1]}
            groups.append({"series": "online", "variation": case, "scheme": scheme, "trials": len(usable),
                           "successes": len(good), "failures": len(usable) - len(good),
                           "providerFailures": len(samples) - len(usable), "metrics": metrics})
    return groups


def save(out: Path, rows: list[dict], reasoning: str, repeats: int, stop_reason: str | None = None,
         *, environment: dict | None = None) -> None:
    groups = summarize(rows)
    metadata = {**(environment or {}), "reasoning": reasoning, "trialsPerSchemeAndQuestion": repeats}
    out.parent.mkdir(parents=True, exist_ok=True)
    for extension in ("json", "csv"):
        tmp = out.with_suffix("." + extension + ".part")
        if extension == "json":
            tmp.write_text(json.dumps({
                "environment": metadata,
                "stopReason": stop_reason, "groups": groups, "trials": rows}, ensure_ascii=False, indent=2) + "\n")
        else:
            columns = list(dict.fromkeys(key for row in rows for key in row))
            with tmp.open("w", newline="", encoding="utf-8") as output:
                writer = csv.DictWriter(output, fieldnames=columns, lineterminator="\n")
                writer.writeheader()
                writer.writerows(rows)
        os.replace(tmp, out.with_suffix("." + extension))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway", type=Path, required=True, help="locally built Go gateway")
    parser.add_argument("--state", type=Path, default=Path.home() / ".local/state/industrial-thesis/phase2c")
    parser.add_argument("--out", type=Path, default=ROOT / "crypto-service/experiments/phase2c-online")
    parser.add_argument("--repeats", type=int, default=30)
    parser.add_argument("--resume", action="store_true", help="append only unfinished slots to an existing run")
    parser.add_argument("--reasoning", choices=("low", "medium", "high"), default="low")
    args = parser.parse_args()
    if not 1 <= args.repeats <= 100:
        parser.error("repeats must be between 1 and 100")
    token = os.environ.get("THESIS_BENCH_TOKEN") or getpass("管理员会话令牌：")
    if "access.manage" not in request(8092, "/api/thesis/session", token)["permissions"]:
        raise PermissionError("evaluation requires an administrator session")
    records = []
    environment = {}
    report = args.out.with_suffix(".json")
    if args.resume:
        saved = json.loads(report.read_text())
        environment = saved["environment"]
        if environment["reasoning"] != args.reasoning or environment["trialsPerSchemeAndQuestion"] != args.repeats:
            parser.error("resume requires the original reasoning and repetition count")
        records = saved["trials"]
        model = request(8093, "/api/agent/status", token)["model"]
        if any(row.get("model") not in (None, model) for row in records):
            parser.error("resume requires the original model")
    elif report.exists():
        parser.error("use --resume for an existing result or choose a new --out path")
    finished = {(row["trial"], row["variation"], row["scheme"]) for row in records
                if not provider_billing_failure(row)}
    with ExitStack() as stack:
        start_services(stack, args.gateway.resolve(), args.state.resolve())
        for trial in range(1, args.repeats + 1):
            engines = tuple(ENGINES) if trial % 2 else tuple(reversed(ENGINES))
            for question in QUESTIONS:
                for scheme in engines:
                    if (trial, question[0], scheme) in finished:
                        continue
                    row = run_case(token, scheme, question, trial, args.reasoning)
                    records.append(row)
                    print(trial, question[0], scheme, row["status"], row["success"], flush=True)
                    if provider_billing_failure(row):
                        if row.get("failureClass") not in ("provider_billing", "provider_quota"):
                            row["failureClass"] = "provider_billing"
                        save(args.out, records, args.reasoning, args.repeats, "provider_billing",
                             environment=environment)
                        raise SystemExit("模型服务返回计费或额度限制，已保存现有测量")
                    save(args.out, records, args.reasoning, args.repeats, environment=environment)
    if not any(row["success"] for row in records):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
