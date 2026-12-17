import type { AgentEvent, AgentTask } from "../../api/thesis/agent";

export function promptParts(raw: string) {
  const match = raw.match(/^([\s\S]*?)\n\n【工况：([^｜\]]+)｜([\s\S]+)】$/);
  return match
    ? { question: match[1].trim(), contextLabel: match[2].trim(), context: match[3].trim() }
    : { question: raw, contextLabel: "", context: "" };
}

export function actorLabel(actor: AgentEvent["actor"]) {
  return { coordinator: "主控调度", data: "数据专家", maintenance: "运维专家" }[actor] ?? "协同助手";
}

// Keep unmatched starts (including work in progress), errors and delegation boundaries visible.
export function keyEvents(events: AgentEvent[]) {
  return events.filter((event, index) => {
    if (event.summary || event.durationMs !== undefined) return true;
    const next = events[index + 1];
    if (next?.actor !== event.actor) return true;
    if (event.type === "tool_start" && next.type === "tool_end") {
      return !event.tool || event.tool !== next.tool || event.title !== next.title;
    }
    return event.type !== "thinking_start" || next.type !== "thinking_end";
  });
}

export function eventDuration(ms: number) {
  if (ms >= 1000) return (ms / 1000).toFixed(2) + " s";
  if (ms === 0) return "0 ms";
  return ms.toFixed(ms >= 10 ? 1 : 2) + " ms";
}


// A historical citation is relative to its conversation. Never fall back to the same ID in another turn.
export function citationTarget(turns: AgentTask[], current: AgentTask, reference = "") {
  const match = reference.match(/^H(\d+)(E\d+)$/);
  return match
    ? { source: turns.find(task => task.turn === Number(match[1])), id: match[2] }
    : { source: current, id: reference };
}
