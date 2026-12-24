"""Create and restore private, integrity-checked DocuForge state backups."""
from __future__ import annotations

import argparse
from contextlib import closing
import fcntl
from hashlib import file_digest, sha256
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile

STATE_DATABASE = "publisher.sqlite3"
STATE_TABLES = {
    "request": {"id", "source_sha256", "folder", "docx_id", "pdf_id", "receipt_id", "manifest", "receipt"},
    "artifact": {"request_id", "name", "payload"},
    "event": {"sequence", "request_id", "occurred_at", "stage", "detail"},
}
DIGEST = re.compile(r"[0-9a-f]{64}")


class StateArchiveError(Exception):
    """An actionable state backup or restore failure."""


def _private_directory(path: Path, *, create=False):
    if create:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink() or not path.is_dir():
        raise StateArchiveError("State and backup locations must be real directories")
    info = path.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise StateArchiveError("State and backup directories must be operator-owned and private")


def _regular_private_file(path: Path):
    if path.is_symlink() or not path.is_file():
        raise StateArchiveError("State database or backup must be a regular file")
    info = path.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise StateArchiveError("State database or backup must be operator-owned and private")


def _file_sha256(path: Path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def _open_readonly(path: Path):
    absolute = path.resolve(strict=True)
    uri = f"{absolute.as_uri()}?mode=ro"
    connection = sqlite3.connect(uri, uri=True)
    connection.row_factory = sqlite3.Row
    return connection


def _validate_database(connection):
    connection.row_factory = sqlite3.Row
    check = connection.execute("PRAGMA integrity_check").fetchone()
    if not check or check[0] != "ok":
        raise StateArchiveError("SQLite state integrity check failed")
    tables = {row[0] for row in connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
    if tables != set(STATE_TABLES):
        raise StateArchiveError("SQLite state schema does not match the supported DocuForge state")
    for table, expected in STATE_TABLES.items():
        columns = {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}
        if not expected <= columns:
            raise StateArchiveError(f"SQLite state schema is incomplete for {table}")
    if connection.execute("PRAGMA foreign_key_check").fetchone():
        raise StateArchiveError("SQLite state contains a broken artifact or event reference")
    for request in connection.execute(
            "SELECT id, source_sha256, manifest, receipt FROM request"):
        if (not isinstance(request["source_sha256"], str)
                or not DIGEST.fullmatch(request["source_sha256"])):
            raise StateArchiveError("SQLite state has an invalid source SHA-256")
        rows = connection.execute(
            "SELECT name, payload FROM artifact WHERE request_id=?", (request["id"],))
        stored = {row["name"]: row["payload"] for row in rows}
        if request["manifest"] is None:
            if stored or request["receipt"] is not None:
                raise StateArchiveError("SQLite state has artifacts without a stored manifest")
            continue
        try:
            manifest = json.loads(request["manifest"])
            entries = manifest["artifacts"]
            if not isinstance(entries, list):
                raise TypeError("artifacts must be a list")
            if request["receipt"] is not None:
                receipt = json.loads(bytes(request["receipt"]).decode("utf-8"))
                if receipt != manifest:
                    raise ValueError("receipt differs from manifest")
        except (TypeError, ValueError, KeyError, UnicodeDecodeError) as error:
            raise StateArchiveError("SQLite state has a malformed stored manifest") from error
        expected_names = set()
        for entry in entries:
            if (not isinstance(entry, dict) or not isinstance(entry.get("name"), str)
                    or not isinstance(entry.get("bytes"), int) or isinstance(entry.get("bytes"), bool)
                    or not isinstance(entry.get("sha256"), str)
                    or not DIGEST.fullmatch(entry["sha256"])):
                raise StateArchiveError("SQLite state has a malformed artifact manifest entry")
            name = entry["name"]
            if name in expected_names:
                raise StateArchiveError("SQLite state manifest contains duplicate artifact names")
            expected_names.add(name)
            payload = stored.get(name)
            if (not isinstance(payload, bytes) or len(payload) != entry.get("bytes")
                    or sha256(payload).hexdigest() != entry.get("sha256")):
                raise StateArchiveError("SQLite state artifact does not match its stored manifest")
        if expected_names != set(stored):
            raise StateArchiveError("SQLite state has missing or unexpected artifacts")


def _exclusive_lock(state_dir: Path):
    lock_path = state_dir / "publisher.lock"
    descriptor = os.open(lock_path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
    os.fchmod(descriptor, 0o600)
    lock = os.fdopen(descriptor, "a+")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        lock.close()
        raise StateArchiveError("DocuForge is active; retry the state operation after it stops") from None
    return lock


def backup(state_dir: Path, destination: Path):
    state_dir = Path(state_dir)
    destination = Path(destination)
    _private_directory(state_dir)
    _private_directory(destination.parent)
    source_path = state_dir / STATE_DATABASE
    _regular_private_file(source_path)
    if destination.exists() or destination.is_symlink():
        raise StateArchiveError("Backup destination already exists")
    with _exclusive_lock(state_dir), closing(_open_readonly(source_path)) as source:
        _validate_database(source)
        descriptor, temporary = tempfile.mkstemp(prefix=".docuforge-state-", dir=destination.parent)
        os.fchmod(descriptor, 0o600)
        try:
            with closing(sqlite3.connect(temporary)) as target:
                source.backup(target)
                target.commit()
                _validate_database(target)
            with os.fdopen(descriptor, "rb") as stream:
                os.fsync(stream.fileno())
            os.link(temporary, destination, follow_symlinks=False)
            os.chmod(destination, 0o600)
            directory_fd = os.open(destination.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
        finally:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass
    return _file_sha256(destination)


def restore(source: Path, expected_sha256: str, state_dir: Path):
    source = Path(source)
    state_dir = Path(state_dir)
    if not DIGEST.fullmatch(expected_sha256):
        raise StateArchiveError("A recorded SHA-256 digest is required for state restore")
    _regular_private_file(source)
    if _file_sha256(source) != expected_sha256:
        raise StateArchiveError("State backup SHA-256 does not match the recorded digest")
    with closing(_open_readonly(source)) as archive:
        _validate_database(archive)
    _private_directory(state_dir, create=True)
    with _exclusive_lock(state_dir):
        destination = state_dir / STATE_DATABASE
        if destination.exists() or destination.is_symlink():
            raise StateArchiveError("Restore target already contains DocuForge state")
        descriptor, temporary = tempfile.mkstemp(prefix=".docuforge-restore-", dir=state_dir)
        os.fchmod(descriptor, 0o600)
        try:
            with os.fdopen(descriptor, "wb") as target, source.open("rb") as original:
                shutil.copyfileobj(original, target)
                target.flush()
                os.fsync(target.fileno())
            with closing(_open_readonly(Path(temporary))) as restored:
                _validate_database(restored)
            os.link(temporary, destination, follow_symlinks=False)
            os.chmod(destination, 0o600)
            directory_fd = os.open(state_dir, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
        finally:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass
    return expected_sha256


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    backup_parser = subparsers.add_parser("backup")
    backup_parser.add_argument("state_dir", type=Path)
    backup_parser.add_argument("destination", type=Path)
    restore_parser = subparsers.add_parser("restore")
    restore_parser.add_argument("source", type=Path)
    restore_parser.add_argument("expected_sha256")
    restore_parser.add_argument("state_dir", type=Path)
    args = parser.parse_args()
    try:
        digest = (backup(args.state_dir, args.destination) if args.command == "backup" else
                  restore(args.source, args.expected_sha256, args.state_dir))
        print(json.dumps({"status": "verified", "sha256": digest}))
    except (OSError, sqlite3.Error, StateArchiveError) as error:
        message = str(error) if isinstance(error, StateArchiveError) else type(error).__name__
        parser.exit(1, f"DocuForge state operation blocked: {message}\n")


if __name__ == "__main__":
    main()
