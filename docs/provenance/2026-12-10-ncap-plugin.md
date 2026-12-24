# NCAP-001 | Native plugin approval acceptance

December 10, 2026 • [Issue 600](https://github.com/jlhogarth/CoMind/issues/600) • [PR 601](https://github.com/jlhogarth/CoMind/pull/601) • parent 264c21f86444b29410e0fa150089c31f1b2d89b1

**Decision.** Proceed to a private Development/Test packaging pilot. Keep mandatory controls outside the plugin. In both runs Codex skipped the changed hook and attempted the tool. Skipping an unapproved hook does not deny the underlying action.

## Reproduce

Use Linux, Python 3.12 standard library, a vetted [Codex 0.175.0](https://github.com/openai/codex/releases/tag/rust-v0.175.0) executable on PATH and a clean host with no operational hooks or provider overrides. Review the inline manifest, hooks.json, both probe.sh variants and pins in [the runner](../../scripts/ncap_plugin.py). Both scripts append one letter under PLUGIN_DATA, write a matching denial to stderr and exit 2. The only requested tool command is printf NCAP. The two switches explicitly authorize these two reviewed fixture contents in advance. The second write is gated on observed rejection. No interactive approval UI was tested. Never substitute an operational bundle or auto-approve discovered digests.

```bash
set -eu
python3 scripts/verify_ncap_plugin.py docs/evidence/ncap-plugin-0175.jsonl
capture=$(mktemp)
for run in 1 2; do
  python3 scripts/ncap_plugin.py "$(command -v codex)" --approve-A --renew-B >> "$capture"
done
python3 scripts/verify_ncap_plugin.py "$capture"
```

The fixture installs through plugin add into a new private home and checks the exact cached files, hook identity, declaration and content pins. Each inspection starts app-server with experimental hooks/list. Approval writes only the disposable hooks.state entry with trusted_hash and trusted_content_hash. Each execution starts another Codex process. A Python loopback Responses SSE stub supplies the fixed tool call and captures the native tool output. No model, provider key, Cloud operation or memory service participates. A fallback model metadata warning is expected. Native plugin loading, state classification, script execution and denials are real. The harness does not invoke the script directly.

| Phase | Native status | Cumulative receipts | Tool observation in both runs |
|---|---|---|---|
| Initial A | untrusted | 0 | Sandbox attempted |
| Approve A | trusted | A | NCAP_DENY_A |
| Fresh process, unchanged config | trusted | AA | NCAP_DENY_A |
| Edit cached script only | modified | AA | Sandbox attempted |
| Renew for B | trusted | AAB | NCAP_DENY_B |

[Two captures](../evidence/ncap-plugin-0175.jsonl) • SHA-256 befea2b570418999f056fe402a957835773a840c2e98b2ec2fabb4dfb07402e3. The [offline verifier](../../scripts/verify_ncap_plugin.py) checks runner hash, distinct threads and configurations, approval continuity, exact receipts, outputs, pins and cleanup. It rejected separate edits to receipt count, restart config, renewed output, cleanup and modified hash, plus an incomplete capture. This checks consistency, not cryptographic attestation. Compare binary SHA-256 to the capture when reproducing this Linux build.

## Diagnostics

The first empty workspace startup hit bwrap NETLINK_ROUTE during project document discovery. Only this empty synthetic project uses project_doc_max_bytes=0. Do not carry this setting into CoMind. The fallback tool catalog offered exec_command and rejected shell_command. Both negative controls reached bwrap and failed at NETLINK_ROUTE. That failure proves neither a hook denial nor shell success. On compatible hosts the checker also accepts successful printf output. Temporary helper alias warnings under /tmp did not prevent the hooks. On timeout, unexpected hook, pin mismatch or missing output, discard the run and inspect the version, installed cache, managed requirements and actual tool catalog. Do not weaken policy or refresh pins automatically. Re-run in a new home after resolving the discrepancy.

## Integration sequence

1. Resolve the canonical Thinking Ahead revision and record its SHA-256 and provenance. Package a single reviewed copy under skills/thinking-ahead/SKILL.md in a private versioned plugin. Check existing skill locations and avoid loading duplicate names. Test discovery, selection and removal on each target. Hook approval does not establish skill integrity or prevent untrusted instructions from loading.
2. Build a separate enforcement plugin with plugin.json, extensions.com.openai.hooks pointing to ./hooks.json and contained, dependency-pinned scripts. Reject symlinks, external executables outside an approved runtime, mutable downloads and secret access. Sign the release manifest, including every file digest and intended event, matcher and command. Verify it before installation. Keep caches immutable during a session.
3. Run this fixture on each CLI, OS and host combination. Require the five states plus successful harmless shell controls before qualifying a host. Add skill-only mutation, disabled hook, alternate tool names, timeout, concurrent edit and rollback tests before rollout. Neither hot reload nor protection against changes between check and use was established here.
4. At the existing CoMind pre-dispatch gate, compare the authorized manifest, CLI build and live hooks/list result. Require an exact enabled, trusted identity and both pins with no errors. If absent, modified, ambiguous or unsupported, stop protected work outside Codex. Preserve server-side authority, spend and CI controls. Require a fresh known-denial canary with a correlated receipt after restart or upgrade.
5. Log reviewer, version, host, hashes, decision and receipt references in the RunBook. Quarantine mismatches, review the full diff, explicitly renew per target, restart and retest. For rollback disable dispatch, restore the previous verified artifact, recheck authorization and repeat the canary. Never copy trust state between hosts. No operational approval, managed policy edit, Production change or concurrent Cloud or memory retry is included.

[Upstream change](https://github.com/openai/codex/pull/54619) • [Tagged schema](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/core/config.schema.json)
