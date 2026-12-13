"""Inventory obsolete lattice subject keys or remove them with explicit --apply."""

import argparse
import json
from pathlib import Path
from zipfile import BadZipFile

import numpy as np

from .online_state import check_private, key_id, key_path, profile_id, public_key, read_online_revision


def prune_keys(home: Path, *, apply: bool = False) -> dict:
    revision = read_online_revision(home)
    if revision == 0:
        raise ValueError("an online access revision has not been recorded")
    profile_file = home / "public-key.npz"
    check_private(profile_file)
    with np.load(profile_file, allow_pickle=False) as authority:
        params_id = profile_id(public_key(authority))

    key_dir = home / "subject-keys"
    if key_dir.is_symlink() or not key_dir.is_dir():
        raise ValueError("expected the authority's subject-keys directory")
    result = {"revision": revision, "obsoleteKeys": 0, "obsoleteBytes": 0, "removedKeys": 0, "skippedFiles": 0}
    for path in key_dir.glob("*.npz"):
        try:
            check_private(path)
            if key_path(home, path.stem) != path:
                raise ValueError("unexpected key filename")
            key = np.load(path, allow_pickle=False)
            if isinstance(key, np.ndarray):
                raise ValueError("expected a subject key archive")
            with key:
                metadata = json.loads(key["metadata"].tobytes())
            if not isinstance(metadata, dict) or metadata.get("paramsId") != params_id:
                raise ValueError("key does not belong to this authority")
            issued = metadata.get("revision")
            subject = metadata.get("subjectId")
            if (type(issued) is not int or issued < 1 or not isinstance(subject, str)
                    or metadata.get("keyId") != path.stem or key_id(params_id, subject, issued, metadata.get("purpose")) != path.stem):
                raise ValueError("invalid subject key metadata")
            size = path.stat().st_size
        except (OSError, ValueError, KeyError, BadZipFile, EOFError):
            result["skippedFiles"] += 1
            continue
        if issued >= revision:
            continue
        result["obsoleteKeys"] += 1
        result["obsoleteBytes"] += size
        if apply:
            try:
                path.unlink()
                result["removedKeys"] += 1
            except FileNotFoundError:
                continue
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--apply", action="store_true", help="delete only keys older than the persisted online revision")
    args = parser.parse_args()
    print(json.dumps(prune_keys(args.state,apply=args.apply), indent=2))


if __name__ == "__main__":
    main()
