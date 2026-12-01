"""Security and recovery checks for private DocuForge state archives."""
from contextlib import closing
import os
import json
from hashlib import sha256
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from publish import PublicationError, open_state
from state_archive import StateArchiveError, backup, restore


class StateArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.state = self.root / "state"
        self.state.mkdir(mode=0o700)
        os.chmod(self.state, 0o700)
        self.database = self.state / "publisher.sqlite3"
        with closing(open_state(self.database)) as connection:
            manifest = {"artifacts": [{
                "name": "source.bin", "bytes": 21,
                "sha256": sha256(b"private fixture bytes").hexdigest(),
            }]}
            connection.execute(
                "INSERT INTO request (id, source_sha256, folder, manifest, receipt) "
                "VALUES (?, ?, ?, ?, ?)",
                ("request-001", "a" * 64, "private-folder", json.dumps(manifest),
                 json.dumps(manifest).encode()),
            )
            connection.execute(
                "INSERT INTO artifact (request_id, name, payload) VALUES (?, ?, ?)",
                ("request-001", "source.bin", b"private fixture bytes"),
            )
            connection.execute(
                "INSERT INTO event (request_id, occurred_at, stage, detail) VALUES (?, ?, ?, ?)",
                ("request-001", "2026-12-01T00:00:00Z", "fixture", "{}"),
            )
            connection.commit()
        os.chmod(self.database, 0o600)

    def test_backup_restore_preserves_state_and_is_private(self):
        backup_path = self.root / "state-backup.sqlite3"
        digest = backup(self.state, backup_path)
        self.assertEqual(backup_path.stat().st_mode & 0o777, 0o600)

        restored_dir = self.root / "restored"
        self.assertEqual(restore(backup_path, digest, restored_dir), digest)
        restored_db = restored_dir / "publisher.sqlite3"
        self.assertEqual(restored_db.stat().st_mode & 0o777, 0o600)
        with closing(sqlite3.connect(restored_db)) as connection:
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("SELECT payload FROM artifact").fetchone()[0],
                             b"private fixture bytes")
            self.assertEqual(connection.execute("SELECT stage FROM event").fetchone()[0], "fixture")

    def test_restore_rejects_changed_backup_and_existing_target(self):
        backup_path = self.root / "state-backup.sqlite3"
        digest = backup(self.state, backup_path)
        backup_path.write_bytes(backup_path.read_bytes() + b"tamper")
        with self.assertRaisesRegex(StateArchiveError, "SHA-256"):
            restore(backup_path, digest, self.root / "restored")

        clean = self.root / "clean-backup.sqlite3"
        clean_digest = backup(self.state, clean)
        target = self.root / "existing"
        target.mkdir(mode=0o700)
        (target / "publisher.sqlite3").write_bytes(b"existing")
        with self.assertRaisesRegex(StateArchiveError, "already contains"):
            restore(clean, clean_digest, target)

    def test_backup_refuses_active_publisher_lock(self):
        lock_path = self.state / "publisher.lock"
        with lock_path.open("a+") as lock:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaisesRegex(StateArchiveError, "active"):
                backup(self.state, self.root / "blocked.sqlite3")

    def test_backup_refuses_shared_state_directory(self):
        os.chmod(self.state, 0o750)
        with self.assertRaisesRegex(StateArchiveError, "private"):
            backup(self.state, self.root / "blocked.sqlite3")

    def test_backup_rejects_manifest_artifact_mismatch(self):
        with closing(open_state(self.database)) as connection:
            connection.execute(
                "UPDATE request SET manifest=?, receipt=NULL WHERE id=?",
                (json.dumps({"artifacts": [{"name": "source.bin", "bytes": 21,
                                             "sha256": "0" * 64}]}), "request-001"),
            )
            connection.commit()
        with self.assertRaisesRegex(StateArchiveError, "does not match"):
            backup(self.state, self.root / "blocked.sqlite3")

    def test_state_database_symlink_is_rejected(self):
        link = self.state / "linked.sqlite3"
        link.symlink_to(self.database)
        with self.assertRaisesRegex(PublicationError, "symbolic link"):
            open_state(link)


if __name__ == "__main__":
    unittest.main()
