"""Create independent credentials for the server instance once."""

import base64
import json
import os
from pathlib import Path
import secrets


PRIVATE = Path("/opt/industrial-graduation/private")


def write_once(path: Path, value: str) -> None:
    try:
        with path.open("x", encoding="utf-8") as output:
            output.write(value + "\n")
    except FileExistsError:
        pass


def main() -> None:
    os.umask(0o077)
    for directory in (PRIVATE, PRIVATE / "agent", PRIVATE / "keys", PRIVATE / "vault"):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    write_once(PRIVATE / "postgres.env", "\n".join((
        "POSTGRES_DB=industrial_thesis",
        "POSTGRES_USER=graduation",
        "POSTGRES_PASSWORD=" + secrets.token_hex(24),
    )))
    write_once(PRIVATE / "mongo.env",
               "MONGO_INITDB_ROOT_USERNAME=graduation\nMONGO_INITDB_ROOT_PASSWORD=" + secrets.token_hex(24))
    write_once(PRIVATE / "minio.env",
               "MINIO_ROOT_USER=graduation-vault\nMINIO_ROOT_PASSWORD=" + secrets.token_hex(24))
    for key in ("session", "delegation", "email-verification", "telemetry-cache", "registration-code"):
        value = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
        write_once(PRIVATE / "keys" / f"{key}.key", value)
    for token in ("rpc", "signer"):
        write_once(PRIVATE / "vault" / f"{token}.token", secrets.token_hex(32))

    def password(file: str, name: str) -> str:
        return next(line.split("=", 1)[1] for line in (PRIVATE / file).read_text().splitlines()
                    if line.startswith(name + "="))

    postgres = password("postgres.env", "POSTGRES_PASSWORD")
    mongo = password("mongo.env", "MONGO_INITDB_ROOT_PASSWORD")
    minio = password("minio.env", "MINIO_ROOT_PASSWORD")
    dsn = (
        f"host=127.0.0.1 port=5432 user=graduation password={postgres}"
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
        "MongoURI": f"mongodb://graduation:{mongo}@127.0.0.1:27017/?authSource=admin",
        "MinioEndpoint": "127.0.0.1:9000",
        "MinioKey": "graduation-vault",
        "MinioSecret": minio,
        "CryptoURL": "http://127.0.0.1:8094",
    }))


if __name__ == "__main__":
    main()
