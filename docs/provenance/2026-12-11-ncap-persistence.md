# NCAP-001 | Does Persistent improve restart recovery?

December 11, 2026 (Indianapolis) • [#600](https://github.com/jlhogarth/CoMind/issues/600) • [draft PR #601](https://github.com/jlhogarth/CoMind/pull/601) • parent 3c6376c174e3a4c4347bdc559cdf2fb284e03c06

**Test only.** No observed recovery advantage in this small client comparison. Both modes required an explicit new process and resume prompt. Keep AED supervision, checkpoints, receipt verification and signed dispatch controls. No account access or model performance conclusion follows from a local fixture.

| Codex 0.177.3 | Same thread recovered | Interrupted input present | Unsettled text in recovered request | Final recovered events |
|---|---|---|---|---|
| High | 2/2 | 2/2 | 0/2 | 1 per trial |
| Persistent | 2/2 | 2/2 | 0/2 | 1 per trial |

[Capture](../evidence/ncap-persistence-01773.jsonl) SHA-256 0dd9faf6bd0caf0d99cc4d16c29d8dd2ab87414dd46adf9e228491ddefd09a35. Each line is a new pair of disposable homes. Codex recorded the earlier settled answer and interrupted input in the resumed request. The local server flushed a delta before the harness killed the process. Client rendering of that delta was not measured. Resume explicitly starts another turn. The fixture supplies its response. This checks CLI request history and event counts only.

**Instrumentation issue.** Only Persistent carried the mode marker across all three requests. Its serialized effort was disabled. [The pinned client normalizes that value](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/core/src/session/reasoning_effort.rs#L161). Checking effort alone could misclassify this client. [Turn budget selection](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/core/src/session/step_context.rs#L84-L91) also depends on model metadata. No live deadline was measured.

## Reproduce in isolated Development/Test

Use Linux x86-64, Python 3.12, a reviewed [Codex 0.177.3](https://github.com/openai/codex/releases/tag/rust-v0.177.3) binary from the official npm Linux package and an empty test directory. Pass the native executable, not the Node launcher. The harness runs high then persistent, each with a fresh filtered environment and a loopback-only fixture. Project document discovery is off only inside these empty temporary directories. No operational settings are changed. Discard failed captures and use fresh homes. From the repository root with the native binary on PATH run twice.

```bash
python3 -I -S scripts/ncap_persistence.py "$(command -v codex)"
```

Use a separate Python environment with openai 3.67.0, httpx2 2.18.1, pytest, the [Agents 1.0.0a6 wheel](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.6) and its matching CLI package 0.173.0. Linux wheel SHA-256 413ba61eddf2dc6a1a8162c72f6e9c803ecf93687c5b51f1fda4151856552f8d. Run the first command here and the second in [the upstream checkout at 1d33e10](https://github.com/openai/openai-agents-python/tree/1d33e1040c1ca1fc998687088fcb8b8ef837bc8c/native/codex/tests).

```bash
python3 scripts/verify_ncap_persistent_contract.py -v
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python3 -m pytest -q native/codex/tests/test_stream_text.py native/codex/tests/test_chatgpt_provider.py
```

- Four local tests passed. The [Responses contract](https://developers.openai.com/api/docs/guides/persistent-reasoning) used scripted HTTP for queued status, lost poll, matching deadline, expiry and reconciliation after a lost cancellation reply. Replaying SDK display events against reopened SQLite storage produced one receipt. The [Admin settings](https://developers.openai.com/api/reference/resources/admin/subresources/organization/) comparison identified a synthetic match, drift and unavailable governance. No actual admin key or dashboard read. No native API execution, provider tool deduplication or consumer chat delivery established.
- All 42 upstream tests in those two files passed using synthetic login and retry data. Initial isolated login subprocess could not import the package from PYTHONPATH. Reproduced successfully with an isolated environment and installed package paths, preserving isolated mode. No evidence of reduced real account prompts yet.
- The older app-server probe hit the managed sandbox NETLINK_ROUTE restriction on 0.174.0 and 0.177.3. Both prompt-free Cloud resume attempts stopped before selection because managed requirements could not be enforced. No submission. Neither blocker establishes a Persistent regression.

## Handoff and limits

T1, reversible test artifacts only under L4A, GOV-001, GOV-DEV-016, CE and AED-APP-002. Local compute and existing checks only. Revert the test commit to roll back. No Production, external effects from the fixture, credentials, paid inference, deployment, account or policy changes. No new automation.

Use a compatible authorized runner for the original 0.174.0 Cloud gate, confirm included allowance, then check one synthetic ID for independent progress while disconnected and one result from iPhone after reconnection. Keep scripted Cloud as a separate follow-on. Live Astra needs verified funding and a fresh bounded authorization through the existing guard. Record activation, cutoff, tool receipts, recovery by ID and independent destination acknowledgement separately. A signed grant for a different model cannot be reused. Existing monitors and the conversation return lane retain ownership.
