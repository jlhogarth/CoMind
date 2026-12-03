import copy
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from docuforge.manifest import build_manifest, verify_manifest
from living_documents import LivingDocument, Reader, canonical, digest


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = json.loads((ROOT / "living_documents/platform_overview.json").read_text())
SOURCE = MANIFEST["sources"][0]["id"]
PUBLIC = Reader("reader-a", frozenset([SOURCE]), frozenset(["public"]), "grant-v1")


class LivingProof(unittest.TestCase):
    def test_returned_representation_cannot_poison_cache_or_snapshot(self):
        doc = LivingDocument(MANIFEST, ROOT)
        first = doc.render(PUBLIC, "public")
        expected = copy.deepcopy(first)
        first["content"] = "Synthetic caller tampering"
        first["sha256"] = digest(first["content"].encode())
        first["source_revisions"][0]["sha256"] = "synthetic-tampering"
        again = doc.render(PUBLIC, "public")
        self.assertEqual(again["content"], expected["content"])
        self.assertEqual(again["source_revisions"], expected["source_revisions"])
        again["source_revisions"][0]["revision"] = "synthetic-cache-hit-tampering"
        self.assertEqual(doc.render(PUBLIC, "public")["source_revisions"], expected["source_revisions"])
        with tempfile.TemporaryDirectory() as folder:
            destination = Path(folder) / "snapshot.md"
            with self.assertRaisesRegex(ValueError, "unverified_representation"):
                doc.snapshot(PUBLIC, first, destination)
            self.assertFalse(destination.exists())

    def test_manifest_is_owned_and_changed_content_invalidates_cache(self):
        manifest = copy.deepcopy(MANIFEST)
        doc = LivingDocument(manifest, ROOT)
        first = doc.render(PUBLIC, "public")
        manifest["family"] = "Synthetic external manifest mutation"
        self.assertEqual(doc.render(PUBLIC, "public")["content"], first["content"])
        doc.manifest["family"] = "Synthetic reviewed new title"
        changed = doc.render(PUBLIC, "public")
        self.assertFalse(changed["cache_hit"])
        self.assertNotEqual(changed["cache_key"], first["cache_key"])
        self.assertIn("Synthetic reviewed new title", changed["content"])
        with tempfile.TemporaryDirectory() as folder:
            destination = Path(folder) / "old-manifest.md"
            with self.assertRaisesRegex(ValueError, "manifest_revision_changed"):
                doc.snapshot(PUBLIC, first, destination)
            self.assertFalse(destination.exists())

    def test_three_audiences_cache_snapshot_and_source_revision(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "README.md").write_bytes((ROOT / "README.md").read_bytes())
            doc = LivingDocument(MANIFEST, root)
            rendered = [doc.render(PUBLIC, audience, depth=2) for audience in
                        ("strategic", "technical", "public")]
            for item in rendered:
                self.assertIn(MANIFEST["sources"][0]["approved_excerpt"], item["content"])
                self.assertIn(MANIFEST["audience_copy"][item["audience"]], item["content"])
                self.assertTrue(all(copy not in item["content"] for audience, copy in MANIFEST["audience_copy"].items()
                                    if audience != item["audience"]))
                self.assertEqual(item["mode"], "L1")
                self.assertEqual(item["verification"], "deterministic_source_excerpt")
            self.assertTrue(doc.render(PUBLIC, "public", depth=2)["cache_hit"])
            self.assertFalse(doc.render(Reader("reader-b", PUBLIC.allowed_sources,
                PUBLIC.allowed_classes, "grant-v1"), "public", depth=2)["cache_hit"])
            receipt = doc.snapshot(PUBLIC, rendered[2], root / "archive" / "overview.md")
            self.assertEqual(receipt["sha256"], digest((root / "archive/overview.md").read_bytes()))
            (root / "README.md").write_text((root / "README.md").read_text() + "\nControlled revision.\n")
            with self.assertRaisesRegex(ValueError, "source_revision_changed"):
                doc.render(PUBLIC, "public", depth=2)
            revised = copy.deepcopy(MANIFEST)
            revised["sources"][0]["sha256"] = digest((root / "README.md").read_bytes())
            revised["sources"][0]["revision"] = "controlled-test-revision"
            self.assertFalse(LivingDocument(revised, root).render(PUBLIC, "public", depth=2)["cache_hit"])

    def test_protected_marker_never_retrieved_for_public_reader(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "protected.txt").write_text("synthetic-protected-marker", encoding="utf-8")
            m = copy.deepcopy(MANIFEST)
            m["classification"] = "restricted"
            m["sources"] = [{"id": "synthetic:protected", "path": "protected.txt",
                "revision": "fixture-v1", "sha256": digest((root / "protected.txt").read_bytes()),
                "classification": "restricted", "approved_excerpt": "synthetic-protected-marker"}]
            with patch.object(LivingDocument, "_read", side_effect=AssertionError("retrieval occurred")):
                with self.assertRaises(PermissionError):
                    LivingDocument(m, root).render(PUBLIC, "public")
            with self.assertRaises(PermissionError):
                LivingDocument(m, root).render(Reader("internal", frozenset(["synthetic:protected"]),
                    frozenset(["restricted"]), "v1"), "public")

    def test_policy_revision_and_auth_scope_partition_cache(self):
        doc = LivingDocument(MANIFEST, ROOT)
        first = doc.render(PUBLIC, "technical")
        self.assertNotEqual(first["cache_key"], doc.render(Reader("reader-a", PUBLIC.allowed_sources,
            PUBLIC.allowed_classes, "grant-v2"), "technical")["cache_key"])
        changed = copy.deepcopy(MANIFEST)
        changed["policy_version"] = "GAM-001-v2"
        self.assertNotEqual(first["cache_key"], LivingDocument(changed, ROOT).render(PUBLIC, "technical")["cache_key"])
        with self.assertRaises(ValueError):
            doc.render(PUBLIC, "technical", language="fr")

    def test_source_class_denial_before_read_for_internal_audience(self):
        manifest = copy.deepcopy(MANIFEST)
        manifest["sources"][0]["classification"] = "restricted"
        doc = LivingDocument(manifest, ROOT)
        with patch.object(doc, "_read", side_effect=AssertionError("retrieval occurred")):
            with self.assertRaises(PermissionError):
                doc.render(PUBLIC, "technical")

    def test_decision_editions_and_private_export_share_authorized_revision(self):
        run = "https://github.com/jlhogarth/CoMind/actions/runs/46577285323"
        guidance = "https://docs.github.com/en/actions/how-tos/troubleshoot-workflows"
        case = (
            "Synthetic Test decision, revision 1. The 30-minute observation window was missed. "
            "The receipt arrived approximately 879.7 minutes after the due slot.\n\nThe cause remains uncertain. "
            "Disposition: defer under a synthetic Test operator grant pending independent review."
        )
        guidance_excerpt = "Scheduled events can be delayed during periods of high loads of GitHub Actions workflow runs."
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "decision.md"
            source.write_text(f"{case}\n\nSources: {run}\n{guidance}\n", encoding="utf-8")
            guidance_source = root / "scheduler-guidance.md"
            guidance_source.write_text(guidance_excerpt + "\n", encoding="utf-8")
            manifest = copy.deepcopy(MANIFEST)
            manifest["document_id"] = "comind.test.runbook-scheduler-decision"
            manifest["family"] = "RunBook Scheduler Decision"
            manifest["sources"] = [{
                "id": run, "path": source.name, "revision": "46577285323",
                "sha256": digest(source.read_bytes()), "classification": "public",
                "approved_excerpt": case,
            }, {
                "id": guidance, "path": guidance_source.name, "revision": "excerpt-2026-12-01",
                "sha256": digest(guidance_source.read_bytes()), "classification": "public",
                "approved_excerpt": guidance_excerpt,
            }]
            manifest["audience_copy"] = {
                "strategic": "Keep the independent observation path available while the delay is under review.",
                "technical": "Compare the due slot, observation time, and threshold before accepting a schedule receipt.",
                "public": "A Test monitoring check arrived too late for the planned window and is under review.",
            }
            reader = Reader("synthetic-operator", frozenset([run, guidance]), PUBLIC.allowed_classes, "grant-v1")
            doc = LivingDocument(manifest, root)
            editions = [doc.render(reader, audience, depth=2) for audience in manifest["audiences"]]
            self.assertEqual(len({edition["sha256"] for edition in editions}), 3)
            for edition in editions:
                self.assertIn(case, edition["content"])
                self.assertIn(guidance_excerpt, edition["content"])
                self.assertEqual([source["id"] for source in edition["source_revisions"]], [run, guidance])
                self.assertEqual(edition["source_revisions"], editions[0]["source_revisions"])

            destination = root / "private-decision.md"
            renewed = Reader(reader.subject, reader.allowed_sources, reader.allowed_classes, "grant-v2")
            other = Reader("other-synthetic-operator", reader.allowed_sources, reader.allowed_classes, "grant-v1")
            for mismatched in (renewed, other):
                with self.assertRaisesRegex(PermissionError, "representation_scope_changed"):
                    doc.snapshot(mismatched, editions[1], destination)
                self.assertFalse(destination.exists())
            revoked = Reader(reader.subject, frozenset(), reader.allowed_classes, "grant-v3")
            with patch.object(doc, "_read", side_effect=AssertionError("retrieval occurred")):
                with self.assertRaises(PermissionError):
                    doc.render(revoked, "technical")
                with self.assertRaises(PermissionError):
                    doc.snapshot(revoked, editions[1], destination)
            authorized = doc.render(renewed, "technical", depth=2)
            receipt = doc.snapshot(renewed, authorized, destination)
            expected_context = {
                "subject": "synthetic-operator", "scope_revision": "grant-v2",
                "allowed_classes": ["public"], "allowed_sources": sorted([run, guidance]),
            }
            self.assertEqual(receipt["reader_authority"], {
                "scope_revision": "grant-v2", "sha256": digest(canonical(expected_context)),
            })
            self.assertNotEqual(receipt["reader_authority"]["sha256"],
                                digest(canonical({**expected_context, "scope_revision": "grant-v1"})))
            self.assertNotIn("synthetic-operator", json.dumps(receipt))
            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(destination.stat().st_mode), 0o600)
            package = build_manifest(manifest["document_id"], "1", receipt["source_revisions"],
                                     [destination], classification="internal", engine=receipt["provider"])
            self.assertTrue(verify_manifest(package, root))
            self.assertEqual(package["sources"], receipt["source_revisions"])
            self.assertEqual(package["artifacts"][0]["sha256"], receipt["sha256"])
            recorded_receipt = doc.events[-1]["receipt"]
            expected_receipt = copy.deepcopy(recorded_receipt)
            authorized["source_revisions"][0]["revision"] = "synthetic-render-mutation"
            self.assertEqual(receipt["source_revisions"], expected_receipt["source_revisions"])
            receipt["source_revisions"][1]["sha256"] = "synthetic-receipt-mutation"
            receipt["reader_authority"]["scope_revision"] = "synthetic-authority-mutation"
            receipt["sha256"] = "synthetic-artifact-mutation"
            self.assertEqual(recorded_receipt, expected_receipt)
            self.assertEqual(recorded_receipt["sha256"], digest(destination.read_bytes()))
            guidance_source.write_text("Synthetic changed guidance", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "source_revision_changed"):
                doc.render(renewed, "technical", depth=2)
            destination.write_text("Synthetic tampering", encoding="utf-8")
            self.assertFalse(verify_manifest(package, root))


if __name__ == "__main__":
    unittest.main()
