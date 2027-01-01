# NCAP-600 native recovery retry: successor checkpoint

Operation: NCAP-600-NATIVE-RETRY-20261130.
Observed November 29 Indiana time, November 30 UTC.
Predecessor: [initial checkpoint](2026-11-29-ncap-native-codex-adoption.md).
Owner: [issue #600](https://github.com/jlhogarth/CoMind/issues/600), [PR #601](https://github.com/jlhogarth/CoMind/pull/601), branch issue-600-ncap-native-codex-probe.
Authority: Joseph explicitly requested diagnosis, workaround and retry under standing L4A. T1 isolated code/standard-runner verification. No live security policy, provider credential, billing or Production change.

## Diagnosis and workaround

The initial Work host independently reproduces both bwrap NETLINK_ROUTE socket denial and unshare network namespace denial. Its process reports Seccomp mode 2, NoNewPrivs 1 and no effective capabilities. These observations establish an execution-host incompatibility with the nested sandbox; they do not identify the exact upstream host policy rule.

A standard GitHub Linux runner passes the bwrap network-isolation prerequisite with stable codex-cli 0.172.0. The initial host uses 0.172.0-alpha.2. The hosted workflow preserves read-only sandbox, networkAccess false, untrusted approval policy and user reviewer. No sandbox bypass flag or sysctl change is used.

The original empty-session test was insufficient: thread/start returned an ID, but process restart returned no rollout found because no history had been durably materialized. The revised probe writes a harmless isolated checkpoint using the documented thread/inject_items API, verifies the actual rollout on disk, terminates the producer and starts a separate app-server process.

The paginated-history attempts restored the session and settings and retained the checkpoint bytes on disk, but the checkpoint did not appear in the visible items view or the independently materialized native fork. This is an observed limitation of this zero-turn scenario, not a proven general defect in model history. The first legacy attempt used an unsupported paginated read endpoint and failed explicitly. The corrected compatibility route uses thread/read for legacy history and verifies inherited raw context through an independent native fork.

## Accepted bounded result

Tested source commit: 9a7b4d202647a1bcda412b4ecce5bda008eeff0d.
[Hosted run 46345745372](https://github.com/jlhogarth/CoMind/actions/runs/46345745372), job 141607496081, completed successfully.
Stable CLI 0.172.0; history_mode legacy.
All required facts were true: checkpoint on disk, producer process stopped, same thread recovered, identical sandbox/approval/reviewer/cwd settings, checkpoint retained after restart, distinct consumer fork identity, exact original checkpoint independently found in the consumer fork rollout.
The visible-items flag remained false and was not used as evidence of consumer delivery.
No model turn was requested, no provider key was supplied and no inference was performed. These are real native app-server and filesystem operations carrying a synthetic checkpoint, not a mocked Codex implementation.

Accepted archive artifact: 15344017355.
ZIP SHA-256: f519fa96399aeb8c806f0a9404f599ca619a76a4406e6dd31a926a1396138785.
Rollout digest observed before restart: 950dfc41caeb3be738dcd805d44c1ee3abf4cb08890758f4198e7b2da1e415c8.
Artifact retention is seven days; permanent summarized provider-log readback for all six completed inspected attempts is [retained JSONL](../evidence/ncap-native-codex-retry-20261130.jsonl).

## Repeat and stop

Run python3 -I -S scripts/ncap_native_codex_probe.py --history-mode legacy on a compatible sandbox host.
The default remains paginated for explicit comparison; its observed raw checkpoint acceptance is unproven.
The workflow checks exact source SHA, uses contents:read and removes checkout credentials, installs exact CLI version, has a five-minute job timeout, and uploads evidence even on failure. The subprocess environment allows only ordinary shell variables and a fresh CODEX_HOME, excluding inherited provider credentials. RPCs have 20-second deadlines, rollout checks five seconds, shutdown five seconds before kill. Temporary session directories are deleted.
Rollback: revert the probe/workflow/evidence changes from this branch. No external service or schema rollback is required. There is no recurring scheduler or persistent worker to turn off.

## Limits, dependencies and continuation

This accepts checkpoint/session/permission recovery through native legacy app-server history only. historyMode selection is an experimental app-server capability. It does not accept codex exec resume parity, active model-turn continuation, per-app automatic approval decisions, consumer ChatGPT conversation delivery, actual model use of the checkpoint, or always-on AED operation.
Do not enable legacy history across the product based on this isolated proof. Keep the PR draft for broader adoption review. The next implementation step is binding an approved compatible executor in the existing AED/Foundry owner lane, followed by its bounded semantic-progress and stop/receipt acceptance. Funding remains with #590/#591; no credential or financial gate is transferred.
The canonical Development RunBook was read before continuation. A matching recovery event will be appended and independently read back before reporting closeout.
Recovery state: partial overall; accepted for the bounded native checkpoint proof. No human approval is pending for this completed slice.

Official documentation: https://learn.chatgpt.com/docs/app-server, sections Start or resume a thread and Inject items into a thread. The API explicitly distinguishes raw context injection from starting a model turn; native historyMode legacy/paginated selection is experimental.
CE correction: do not equate a returned session ID with a saved checkpoint. Materialize durable history and verify a native consumer before claiming checkpoint recovery.
