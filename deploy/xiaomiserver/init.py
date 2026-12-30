"""Create or bind server credentials for the shared-infra xiaomiserver deployment.

Existing credential files under /opt/industrial-graduation/private are never
overwritten. For a brand-new host using pre-provisioned accounts on the shared
sc-postgres / mongo / minio instances, pass:
  THESIS_SHARED_PG_PASSWORD
  THESIS_SHARED_MONGO_PASSWORD
  THESIS_SHARED_MINIO_PASSWORD
If omitted on a fresh host, random passwords are generated and must be created
with matching roles/users/buckets on the shared sc-postgres, mongo, and minio
containers before starting the stack.
"""

import base64
import json
import os
from pathlib import Path
import secrets


PRIVATE = Path("/opt/industrial-graduation/private")


def write_once(path: Path, value: str) -> bool:
    try:
        with path.open("x", encoding="utf-8") as output:
            output.write(value + "\n")
        return True
    except FileExistsError:
        return False


def shared_secret(env_name: str) -> tuple[str, bool]:
    provided = os.environ.get(env_name, "").strip()
    if provided:
        return provided, False
    return secrets.token_hex(24), True


def main() -> None:
    os.umask(0o077)
    for directory in (PRIVATE, PRIVATE / "agent", PRIVATE / "keys", PRIVATE / "vault"):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)

    pg_user = os.environ.get("THESIS_SHARED_PG_USER", "graduation").strip() or "graduation"
    mongo_user = os.environ.get("THESIS_SHARED_MONGO_USER", "graduation").strip() or "graduation"
    minio_user = os.environ.get("THESIS_SHARED_MINIO_USER", "graduation-vault").strip() or "graduation-vault"

    pg_pw, pg_generated = shared_secret("THESIS_SHARED_PG_PASSWORD")
    mongo_pw, mongo_generated = shared_secret("THESIS_SHARED_MONGO_PASSWORD")
    minio_pw, minio_generated = shared_secret("THESIS_SHARED_MINIO_PASSWORD")

    created_pg = write_once(PRIVATE / "postgres.env", "\n".join((
        "POSTGRES_DB=industrial_thesis",
        f"POSTGRES_USER={pg_user}",
        f"POSTGRES_PASSWORD={pg_pw}",
    )))
    created_mongo = write_once(PRIVATE / "mongo.env", "\n".join((
        f"MONGO_INITDB_ROOT_USERNAME={mongo_user}",
        f"MONGO_INITDB_ROOT_PASSWORD={mongo_pw}",
    )))
    created_minio = write_once(PRIVATE / "minio.env", "\n".join((
        f"MINIO_ROOT_USER={minio_user}",
        f"MINIO_ROOT_PASSWORD={minio_pw}",
    )))
    for key in ("session", "delegation", "email-verification", "telemetry-cache", "registration-code"):
        value = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
        write_once(PRIVATE / "keys" / f"{key}.key", value)
    for token in ("rpc", "signer"):
        write_once(PRIVATE / "vault" / f"{token}.token", secrets.token_hex(32))

    def field(file: str, name: str) -> str:
        return next(line.split("=", 1)[1] for line in (PRIVATE / file).read_text().splitlines()
                    if line.startswith(name + "="))

    pg_user = field("postgres.env", "POSTGRES_USER")
    postgres = field("postgres.env", "POSTGRES_PASSWORD")
    mongo_user = field("mongo.env", "MONGO_INITDB_ROOT_USERNAME")
    mongo = field("mongo.env", "MONGO_INITDB_ROOT_PASSWORD")
    minio_user = field("minio.env", "MINIO_ROOT_USER")
    minio = field("minio.env", "MINIO_ROOT_PASSWORD")
    dsn = (
        f"host=sc-postgres port=5432 user={pg_user} password={postgres}"
        " dbname=industrial_thesis sslmode=disable"
    )
    write_once(PRIVATE / "backend.env", "\n".join((
        "THESIS_PG_DSN=" + dsn,
        "THESIS_REDIS_ADDR=127.0.0.1:6382",
        "THESIS_TELEMETRY_CACHE_ADDR=127.0.0.1:6382",
        "THESIS_VAULT_STATE=/vault",
        "THESIS_SESSION_KEY_FILE=/keys/session.key",
        "THESIS_DELEGATION_KEY_FILE=/keys/delegation.key",
        "THESIS_EMAIL_VERIFICATION_KEY_FILE=/keys/email-verification.key",
        "THESIS_TELEMETRY_CACHE_KEY_FILE=/keys/telemetry-cache.key",
        "THESIS_REGISTRATION_CODE_KEY_FILE=/keys/registration-code.key",
        "THESIS_ADMIN_PASSWORD=" + secrets.token_hex(18),
    )))
    write_once(PRIVATE / "agent" / "postgres.yaml", "postgres:\n  dsn: " + dsn)
    write_once(PRIVATE / "agent" / "local.json", json.dumps({
        "modelConfigPath": "/app/config/models.local.yaml",
        "postgresConfigPath": "/app/config/postgres.yaml",
        "industrialApiBaseUrl": "http://127.0.0.1:8092/api/thesis",
    }))
    write_once(PRIVATE / "vault" / "connection.json", json.dumps({
        "MongoURI": f"mongodb://{mongo_user}:{mongo}@mongo:27017/?authSource=admin",
        "MinioEndpoint": "minio:9000",
        "MinioKey": minio_user,
        "MinioSecret": minio,
        "CryptoURL": "http://127.0.0.1:8094",
    }))

    generated = [
        name for name, created, gen in (
            ("sc-postgres (role/db industrial_thesis)", created_pg, pg_generated),
            ("mongo (user/db industrial_vault)", created_mongo, mongo_generated),
            ("minio (user/policy/buckets industrial-docs & industrial-thesis-avatars)", created_minio, minio_generated),
        ) if created and gen
    ]
    if generated:
        print("Notice: generated new shared-infra passwords in /opt/industrial-graduation/private/*.env.")
        print("Ensure matching accounts/resources exist on: " + ", ".join(generated))


if __name__ == "__main__":
    main()
