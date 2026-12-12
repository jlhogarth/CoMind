"""Recovery regressions, including an abrupt process exit after a successful create."""
from contextlib import closing
from uuid import uuid4
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from drive import FOLDER_MIME, PublicationError
from live_interruption_test import run as run_live
from manifest import build_manifest
from publish import (digest, review_binding, development_provenance, events, open_state, publish,
                     runbook_events, toolchain_versions, work_key)

FOLDER = "private_test_folder"
REQUEST = "fixture-run-001"
SOURCE = b'{"title":"synthetic fixture"}'


class FixtureDrive:
    def __init__(self, root):
        self.root = root
        self.stop_after_create = False
        self.folder_shared = False
        self.folder_owned = True

    def reserve(self, count):
        path = self.root / "reserve"
        with path.open("a") as log:
            log.write("reserve\n")
        return [f"fixture-id-{i}" for i in range(count)]

    def metadata(self, file_id):
        if file_id == FOLDER:
            return {"id": FOLDER, "mimeType": FOLDER_MIME, "shared": self.folder_shared,
                    "ownedByMe": self.folder_owned,
                    "trashed": False, "capabilities": {"canAddChildren": True}}
        entry = self.root / f"{file_id}.json"
        return json.loads(entry.read_text()) if entry.exists() else None

    def create(self, file_id, name, mime, folder, payload):
        if self.metadata(file_id):
            raise AssertionError("duplicate upload")
        (self.root / file_id).write_bytes(payload)
        (self.root / f"{file_id}.json").write_text(json.dumps({
            "id": file_id, "name": name, "mimeType": mime, "parents": [folder],
            "shared": False, "trashed": False, "size": len(payload),
        }))
        if self.stop_after_create:
            os._exit(71)
        return True

    def files_named(self, folder, name):
        return [entry for path in self.root.glob("fixture-id-*.json")
                if (entry := json.loads(path.read_text()))["name"] == name
                and entry["parents"] == [folder]]

    def read(self, file_id, size):
        return (self.root / file_id).read_bytes()


def prepared(source, engine, request_id, folder):
    payloads = {"fixture.docx": b"synthetic word", "fixture.pdf": b"synthetic pdf"}
    with TemporaryDirectory() as directory:
        paths = []
        for name, payload in payloads.items():
            path = Path(directory) / name
            path.write_bytes(payload)
            paths.append(path)
        manifest = build_manifest("DFG-FIXTURE", "1", [], paths,
                                  destinations=[{"folder_id": folder}],
                                  editable_sources={"fixture.pdf": "fixture.docx"},
                                  validation={name: [{"status": "PASS"}] for name in payloads})
    return manifest, payloads


class PublishTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.drive = FixtureDrive(self.root)
        self.db = self.root / "state.sqlite"
        patcher = patch("publish.prepare", side_effect=prepared)
        self.prepare = patcher.start()
        self.addCleanup(patcher.stop)

    def run_request(self, source=SOURCE):
        with closing(open_state(self.db)) as conn:
            return publish(conn, self.drive, source, REQUEST, FOLDER)

    def read_events(self):
        with closing(open_state(self.db)) as conn:
            return events(conn, REQUEST)

    def test_missing_ledger_with_prior_receipt_blocks_before_reservation(self):
        self.drive.create("fixture-id-prior", f"{work_key()}_{REQUEST}_receipt.json",
                          "application/json", FOLDER, b"prior")
        with self.assertRaisesRegex(PublicationError, "reconcile_drive_ids"):
            self.run_request()
        self.assertFalse((self.root / "reserve").exists())
        self.assertEqual(len(list(self.root.glob("fixture-id-*.json"))), 1)
        self.assertEqual(self.read_events()[-1]["detail"]["phase"], "reconcile_drive_ids")

    def test_conflicting_document_blocks_before_pending_receipt_create(self):
        self.interrupt_receipt(False)
        self.drive.create("fixture-id-conflict", "fixture.pdf", "application/pdf", FOLDER, b"other")
        with self.assertRaisesRegex(PublicationError, "reconcile_drive_ids"):
            self.run_request()
        self.assertIsNone(self.drive.metadata("fixture-id-2"))

    def test_trashed_reserved_file_blocks_before_other_writes(self):
        self.interrupt_receipt(False)
        path = self.root / "fixture-id-0.json"
        path.write_text(json.dumps({**json.loads(path.read_text()), "trashed": True}))
        with self.assertRaisesRegex(PublicationError, "reconcile_drive_ids"):
            self.run_request()
        self.assertIsNone(self.drive.metadata("fixture-id-2"))

    def test_lost_reservation_cannot_allocate_replacement_ids(self):
        with patch.object(self.drive, "create", side_effect=PublicationError("transport")):
            with self.assertRaisesRegex(PublicationError, "transport"):
                self.run_request()
        for pdf_id in ("fixture-id-1", None):
            with closing(open_state(self.db)) as conn:
                conn.execute("UPDATE request SET docx_id=NULL, pdf_id=?, receipt_id=NULL WHERE id=?",
                             (pdf_id, REQUEST))
                conn.commit()
            with self.assertRaisesRegex(PublicationError, "reconcile_drive_ids"):
                self.run_request()
        self.assertEqual((self.root / "reserve").read_text().splitlines(), ["reserve"])

    def test_unowned_folder_blocks_before_reservation(self):
        self.drive.folder_owned = False
        with self.assertRaisesRegex(PublicationError, "destination"):
            self.run_request()
        self.assertFalse((self.root / "reserve").exists())

    def test_abrupt_exit_after_word_create_resumes_same_ids(self):
        pid = os.fork()
        if pid == 0:
            self.drive.stop_after_create = True
            self.run_request()
            os._exit(72)
        _, status = os.waitpid(pid, 0)
        self.assertEqual(os.waitstatus_to_exitcode(status), 71)
        self.assertEqual(self.read_events()[-1]["stage"], "docx_pending")
        self.assertEqual(len(list(self.root.glob("fixture-id-*.json"))), 1)
        word = self.drive.metadata("fixture-id-0")
        result = self.run_request()
        self.assertEqual(result["manifest"]["publication"]["status"], "verified")
        self.assertEqual(result["receipt_readback"]["file_id"], "fixture-id-2")
        self.assertEqual(word, self.drive.metadata("fixture-id-0"))
        self.assertEqual(len(list(self.root.glob("fixture-id-*.json"))), 3)
        self.assertEqual((self.root / "reserve").read_text().splitlines(), ["reserve"])
        replay = self.run_request()
        self.assertEqual(replay["manifest"], result["manifest"])
        self.assertEqual(replay["receipt_readback"]["sha256"], result["receipt_readback"]["sha256"])
        self.prepare.assert_not_called()

    def interrupt_receipt(self, after_create):
        pid = os.fork()
        if pid == 0:
            create = self.drive.create

            def interrupt(file_id, *args):
                if file_id != "fixture-id-2":
                    return create(file_id, *args)
                if after_create:
                    create(file_id, *args)
                os._exit(71)

            self.drive.create = interrupt
            self.run_request()
            os._exit(72)
        _, status = os.waitpid(pid, 0)
        self.assertEqual(os.waitstatus_to_exitcode(status), 71)
        self.assertEqual(self.read_events()[-1]["stage"], "receipt_pending")

    def test_receipt_lost_ack_reuses_original_bytes(self):
        self.interrupt_receipt(True)
        original = (self.root / "fixture-id-2").read_bytes()
        with patch.object(self.drive, "create", side_effect=AssertionError("duplicate")):
            resumed = self.run_request()
            replay = self.run_request()
        self.assertEqual(resumed["receipt_readback"]["sha256"], digest(original))
        self.assertEqual(resumed["manifest"], replay["manifest"])
        self.assertEqual((self.root / "reserve").read_text().splitlines(), ["reserve"])

    def test_corrupt_pending_receipt_cannot_be_published(self):
        self.interrupt_receipt(False)
        with closing(open_state(self.db)) as conn:
            original = json.loads(conn.execute("SELECT receipt FROM request").fetchone()[0])
            for field, value in (("file_id", "wrong-id"), ("readback_sha256", "a" * 64)):
                with self.subTest(field=field):
                    changed = json.loads(json.dumps(original))
                    changed["artifacts"][0]["drive"][field] = value
                    conn.execute("UPDATE request SET receipt=?", ((json.dumps(changed, indent=2, sort_keys=True) + "\n").encode(),))
                    conn.commit()
                    with self.assertRaisesRegex(PublicationError, "receipt differs"):
                        self.run_request()
                    self.assertIsNone(self.drive.metadata("fixture-id-2"))

    def test_tampering_is_a_block_and_never_creates_replacement(self):
        self.run_request()
        (self.root / "fixture-id-0").write_bytes(b"synthetic WORD")
        with self.assertRaisesRegex(PublicationError, "SHA-256 mismatch"):
            self.run_request()
        self.assertEqual(self.read_events()[-1]["stage"], "blocked")
        self.assertEqual(self.read_events()[-1]["detail"]["phase"], "docx_readback")
        with closing(open_state(self.db)) as conn:
            ledger = runbook_events(conn, REQUEST)
        self.assertEqual(ledger[-1]["p_outcome"], "blocked")
        self.assertEqual(ledger[-1]["p_work_key"], "DFG-002")
        self.assertEqual(ledger[-1]["p_source_system"], "manual")
        self.assertEqual(len({e["p_source_ref"] for e in ledger}), len(ledger))
        self.assertEqual(len(list(self.root.glob("fixture-id-*.json"))), 3)

    def test_source_change_is_rejected(self):
        self.run_request()
        with self.assertRaisesRegex(PublicationError, "different source or destination"):
            self.run_request(SOURCE + b" ")

    def test_wrong_folder_or_sharing_blocks_publication(self):
        self.drive.folder_shared = True
        with self.assertRaisesRegex(PublicationError, "shared"):
            self.run_request()
        self.assertFalse((self.root / "reserve").exists())
        self.drive.folder_shared = False
        self.run_request()
        file = self.root / "fixture-id-0.json"
        info = json.loads(file.read_text())
        file.write_text(json.dumps({**info, "parents": ["wrong_folder"]}))
        with self.assertRaisesRegex(PublicationError, "metadata mismatch"):
            self.run_request()

    def test_invalid_lane_key_blocks_before_drive_side_effects(self):
        with patch.dict(os.environ, {"DFG_WORK_KEY": "incorrect"}):
            with self.assertRaisesRegex(PublicationError, "DFG-NNN"):
                self.run_request()
        self.assertFalse((self.root / "reserve").exists())

    def test_missing_verified_file_is_not_recreated(self):
        self.run_request()
        (self.root / "fixture-id-0.json").unlink()
        with self.assertRaisesRegex(PublicationError, "metadata mismatch"):
            self.run_request()
        self.assertIsNone(self.drive.metadata("fixture-id-0"))

    def test_live_harness_interrupts_resumes_and_proves_counts(self):
        with patch("live_interruption_test.Drive", return_value=self.drive):
            result = run_live(SOURCE, REQUEST, FOLDER, self.root / "private_state", "fixture-token")
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["pending_stage"], "docx_pending")
        self.assertTrue(result["resume_verified"])
        self.assertEqual([file["count"] for file in result["files"]], [1, 1, 1])
        self.assertEqual((self.root / "reserve").read_text().splitlines(), ["reserve"])


    def test_reviewed_lane_resumes_with_bound_receipt(self):
        review = {"case_id": str(uuid4()), "receipt_id": str(uuid4()),
                  "source_receipt_id": str(uuid4()), "case_digest": digest(b"case"),
                  "receipt_digest": digest(b"event"), "source_digest": digest(b"source"),
                  "source_revision": "b" * 40, "authority_ref": "fixture-only",
                  "decided_at": "2026-12-01T12:00:00Z", "disposition": "revise"}
        source = json.dumps({"signed_review": review}).encode()
        with patch.dict(os.environ, {"DFG_WORK_KEY": "DFG-003"}, clear=True):
            with self.assertRaisesRegex(PublicationError, "runner pin"):
                self.run_request(source)
            os.environ["DFG_REVIEWED_SOURCE_SHA256"] = digest(source)
            with self.assertRaisesRegex(PublicationError, "runner pin"):
                self.run_request(source + b" ")
            self.assertEqual(review_binding(source), review)
            self.assertFalse((self.root / "reserve").exists())

            def reviewed_pair(*args):
                manifest, artifacts = prepared(*args)
                manifest.update(signed_review=review, request_id=REQUEST,
                                sources=[{"ref": "request-source", "sha256": digest(source)}])
                return manifest, artifacts

            self.prepare.side_effect = reviewed_pair
            folder = self.root / "private_state"
            with patch("live_interruption_test.Drive", return_value=self.drive):
                result = run_live(source, REQUEST, FOLDER, folder, "fixture-token")
            self.assertEqual(result["files"][2]["name"], f"DFG-003_{REQUEST}_receipt.json")
            receipt = json.loads((self.root / result["files"][2]["id"]).read_bytes())
            self.assertEqual(receipt["signed_review"], review)
            with closing(open_state(folder / "publisher.sqlite3")) as conn:
                receipt["signed_review"]["disposition"] = "defer"
                conn.execute("UPDATE request SET receipt=?", (json.dumps(receipt).encode(),))
                conn.commit()
                with self.assertRaisesRegex(PublicationError, "differs"):
                    publish(conn, self.drive, source, REQUEST, FOLDER)

    def test_review_requires_complete_pinned_evidence(self):
        for data in ({}, {"signed_review": None}, {"signed_review": {"disposition": "revise"}}):
            source = json.dumps(data).encode()
            with patch.dict(os.environ, {"DFG_WORK_KEY": "DFG-003",
                                         "DFG_REVIEWED_SOURCE_SHA256": digest(source)}):
                with self.assertRaisesRegex(PublicationError, "Invalid signed"):
                    self.run_request(source)
        self.assertFalse((self.root / "reserve").exists())


class ToolchainTests(unittest.TestCase):
    def test_manifest_toolchain_versions_include_renderer_and_dependencies(self):
        with patch("publish.subprocess.run", return_value=SimpleNamespace(
                stdout="LibreOffice 26.2.1.2\n")) as run, \
             patch("publish.platform.python_version", return_value="3.12.14"), \
             patch("publish.version", side_effect=lambda package: {
                 "python-docx": "1.2.0", "pypdf": "6.21.4"}[package]):
            actual = toolchain_versions("soffice")
        self.assertEqual(actual, {"python": "3.12.14", "python-docx": "1.2.0",
                                  "pypdf": "6.21.4", "libreoffice": "LibreOffice 26.2.1.2"})
        run.assert_called_once_with(["soffice", "--version"], capture_output=True, text=True,
                                    check=True, timeout=10)

    def test_manifest_blocks_when_converter_version_cannot_be_recorded(self):
        with patch("publish.subprocess.run", side_effect=FileNotFoundError):
            with self.assertRaisesRegex(PublicationError, "record the document generation"):
                toolchain_versions("missing-soffice")


class ProvenanceTests(unittest.TestCase):
    def test_candidate_lane_metadata_is_explicit_and_validated(self):
        with patch.dict(os.environ, {
                "DFG_WORK_KEY": "DFG-003", "DFG_DEV_ISSUE": "621",
                "DFG_DEV_COMMIT": "a" * 40, "DFG_DEV_PR": "621"}, clear=True):
            self.assertEqual(work_key(), "DFG-003")
            self.assertEqual(development_provenance(), {
                "issue": 621, "commit": "a" * 40, "pr": 621})

    def test_missing_provenance_stays_unknown_and_malformed_metadata_blocks(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(development_provenance(), {"issue": None, "commit": None, "pr": None})
            self.assertEqual(work_key(), "DFG-002")
        with patch.dict(os.environ, {"DFG_DEV_COMMIT": "short"}, clear=True):
            with self.assertRaisesRegex(PublicationError, "full lowercase Git commit SHA"):
                development_provenance()

    def test_candidate_work_key_binds_receipt_name_and_runbook_source(self):
        with TemporaryDirectory() as directory, patch.dict(
                os.environ, {"DFG_WORK_KEY": "DFG-003"}, clear=True), \
             patch("publish.prepare", side_effect=prepared):
            drive = FixtureDrive(Path(directory))
            with closing(open_state(Path(directory) / "state.sqlite3")) as connection:
                publish(connection, drive, SOURCE, REQUEST, FOLDER)
                events_for_runbook = runbook_events(connection, REQUEST)
            names = [drive.metadata(f"fixture-id-{index}")["name"] for index in range(3)]
        self.assertIn("DFG-003_fixture-run-001_receipt.json", names)
        self.assertTrue(all(event["p_work_key"] == "DFG-003" for event in events_for_runbook))
        self.assertTrue(all(event["p_source_ref"].startswith("docuforge:dfg-003:")
                            for event in events_for_runbook))
