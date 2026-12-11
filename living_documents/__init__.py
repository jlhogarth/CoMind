"""Governed, on-demand representations for immutable source revisions."""
from __future__ import annotations

import hashlib
import json
import os
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path

AUDIENCES = ("strategic", "technical", "public")
CLASSIFICATIONS = ("public", "internal", "confidential", "restricted")


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def canonical(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


@dataclass(frozen=True)
class Reader:
    subject: str
    allowed_sources: frozenset[str]
    allowed_classes: frozenset[str]
    scope_revision: str

    def authority_context(self) -> dict:
        return {"subject": self.subject, "scope_revision": self.scope_revision,
                "allowed_sources": sorted(self.allowed_sources),
                "allowed_classes": sorted(self.allowed_classes)}


class LivingDocument:
    """A local L1 proof. Caller supplies a trusted reader from the existing auth layer."""

    def __init__(self, manifest: dict, root: Path):
        self.manifest = deepcopy(manifest)
        self.root = root.resolve()
        self.cache: dict[str, tuple[Reader, dict]] = {}
        self.events: list[dict] = []
        required = ("document_id", "family", "sources", "audiences", "classification",
                    "disclosure", "structure", "style_version", "template_version",
                    "policy_version", "renderers", "cache_policy", "freshness_policy",
                    "approval", "verification", "snapshot_policy")
        if any(field not in manifest for field in required):
            raise ValueError("incomplete_manifest")
        if manifest["classification"] not in CLASSIFICATIONS or not manifest["sources"]:
            raise ValueError("invalid_manifest")
        if any(a not in AUDIENCES for a in manifest["audiences"]):
            raise ValueError("invalid_audience")
        if "L1" not in manifest["renderers"]:
            raise ValueError("no_deterministic_renderer")
        if "audience_copy" in manifest:
            editions = manifest["audience_copy"]
            if (not isinstance(editions, dict) or set(editions) != set(manifest["audiences"]) or
                    any(not isinstance(copy, str) or not copy.strip() for copy in editions.values())):
                raise ValueError("invalid_audience_copy")

    def _authorize(self, reader: Reader, audience: str) -> None:
        m = self.manifest
        if (not reader.subject or not reader.scope_revision or
                audience not in m["audiences"] or
                m["classification"] not in reader.allowed_classes or
                any(s["id"] not in reader.allowed_sources or s["classification"] not in reader.allowed_classes
                    for s in m["sources"]) or
                (audience == "public" and
                 (m["classification"] != "public" or
                  any(s["classification"] != "public" for s in m["sources"])))):
            self.events.append({"event": "authorization_rejected", "document_id": m["document_id"]})
            raise PermissionError("not_authorized")

    def _read(self) -> list[dict]:
        sources = []
        for source in self.manifest["sources"]:
            path = (self.root / source["path"]).resolve(strict=True)
            if not path.is_relative_to(self.root) or not path.is_file():
                raise ValueError("source_outside_root")
            content = path.read_bytes()
            if digest(content) != source["sha256"]:
                raise ValueError("source_revision_changed")
            excerpt = source["approved_excerpt"]
            if not excerpt or excerpt not in content.decode("utf-8"):
                raise ValueError("approved_excerpt_missing")
            sources.append({"id": source["id"], "revision": source["revision"],
                            "sha256": source["sha256"], "content": excerpt})
        return sources

    def render(self, reader: Reader, audience: str, *, depth: int = 1,
               language: str = "en", format: str = "md", preference: str = "standard") -> dict:
        self._authorize(reader, audience)  # Resolve permission before source read or cache lookup.
        if depth not in (1, 2, 3) or language != "en" or format != "md":
            raise ValueError("unsupported_representation")
        sources = self._read()  # Check revisions even for a cache hit.
        m = self.manifest
        key = digest(canonical({"document_id": m["document_id"], "source_revisions":
            [(s["id"], s["revision"], s["sha256"]) for s in sources],
            "audience": audience, **reader.authority_context(),
            "manifest_sha256": digest(canonical(m)),
            "policy_version": m["policy_version"], "style_version": m["style_version"],
            "template_version": m["template_version"], "language": language,
            "depth": depth, "preference": preference, "format": format}))
        if key in self.cache:
            self.events.append({"event": "cache_hit", "key": key, "avoided_generation_usd": 0})
            return {**deepcopy(self.cache[key][1]), "cache_hit": True}
        # Render each complete approved excerpt so the output and its provenance agree.
        passage = "\n\n".join(source["content"].strip() for source in sources)
        headings = {"strategic": "Strategic and Intellectual",
                    "technical": "Technical and Operational",
                    "public": "Public and Informational"}
        detail = "\n\n## Source inspection\n" + "\n".join(
            f"- {s['id']} @ {s['revision']} (SHA-256: {s['sha256']})" for s in sources) if depth >= 2 else ""
        copy = m.get("audience_copy", {}).get(audience)
        excerpt_heading = "Approved source excerpt" if len(sources) == 1 else "Approved source excerpts"
        body = f"{copy}\n\n## {excerpt_heading}\n\n{passage}" if copy else passage
        text = f"# {m['family']} | {headings[audience]}\n\n{body}{detail}\n"
        result = {"document_id": m["document_id"], "audience": audience, "mode": "L1",
                  "manifest_sha256": digest(canonical(m)),
                  "content": text, "sha256": digest(text.encode()), "source_revisions":
                  [{k: s[k] for k in ("id", "revision", "sha256")} for s in sources],
                  "cache_key": key, "cache_hit": False, "verification": "deterministic_source_excerpt"}
        self.cache[key] = (reader, deepcopy(result))
        self.events.append({"event": "cache_miss", "key": key, "provider_usage": None,
                            "gamma_credits": 0, "generation_usd": 0})
        return result

    def snapshot(self, reader: Reader, representation: dict, destination: Path) -> dict:
        self._authorize(reader, representation["audience"])
        entry = self.cache.get(representation["cache_key"])
        if entry and entry[0] != reader:
            raise PermissionError("representation_scope_changed")
        cached = entry[1] if entry else None
        if not cached or any(cached.get(k) != representation.get(k) for k in
                             ("document_id", "audience", "content", "sha256", "source_revisions", "manifest_sha256")):
            raise ValueError("unverified_representation")
        if representation["manifest_sha256"] != digest(canonical(self.manifest)):
            raise ValueError("manifest_revision_changed")
        self._read()
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.exists():
            raise FileExistsError(destination)
        payload = representation["content"].encode()
        if digest(payload) != representation["sha256"]:
            raise ValueError("representation_digest_mismatch")
        def private_file(path, flags):
            return os.open(path, flags, 0o600)

        with open(destination, "xb", opener=private_file) as stream:
            stream.write(payload)
        if digest(destination.read_bytes()) != representation["sha256"]:
            raise IOError("snapshot_readback_failed")
        receipt = {"document_id": representation["document_id"], "sha256": representation["sha256"],
                   "bytes": len(payload), "source_revisions": deepcopy(cached["source_revisions"]),
                   "reader_authority": {
                       "scope_revision": reader.scope_revision,
                       "sha256": digest(canonical(reader.authority_context())),
                   },
                   "style_version": self.manifest["style_version"],
                   "template_version": self.manifest["template_version"],
                   "policy_version": self.manifest["policy_version"], "provider": "local_L1",
                   "manifest_sha256": representation["manifest_sha256"],
                   "verified_local_readback": True}
        self.events.append({"event": "snapshot_verified", "receipt": deepcopy(receipt)})
        return receipt
