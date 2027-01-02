# NCAP-001 / #665: native OpenAI Conversations API

2026-12-25 | Development/Test | T1 reversible implementation; any native provider persistence is T2 and remains disabled. Related: #590 / merged #591 (funding and atomic Test admission), #387 (conversation interface), #632 (separate Agents sessions), #489 (separate consumer ChatGPT return).

## Baseline and decision

Main at e553df8c13c38b3cf761cf48bbd948fec31e05b2 used Responses with chronological PostgreSQL history and store:false. Repository search and provider source inspection found no live Conversations API creation or continuation. CoMind remains canonical for message identity, branch and owner scope, memory, provenance, recovery and deletion. The native mirror must never replace or silently repair the canonical transcript.

Official sources reviewed 2026-12-25 (page revision dates not presented as publication dates):

- [Conversation state](https://developers.openai.com/api/docs/guides/conversation-state): native conversation ID can carry items across sessions.
- [Data controls](https://developers.openai.com/api/docs/guides/your-data): conversations and items retained until deleted; not Zero Data Retention eligible. store:false does not establish deletion of conversation items.
- [Token counting](https://developers.openai.com/api/docs/guides/token-counting): count the same conversation and new input before generation; context is not free merely because it is provider-stored.
- [Persistent reasoning](https://developers.openai.com/api/docs/guides/persistent-reasoning): incompatible with Conversations API.
- [Delete conversation](https://developers.openai.com/api/reference/resources/conversations/methods/delete/index.html): deleting the enclosing object does not remove its items; item deletion and readback are independently required.

## Bounded implementation

The existing governed OpenAI assistant accepts only an explicit trusted Test binding (not a caller-supplied ID or a new global configuration flag). Validate local conversation identity, tenant/project scope, exact approved next user input, expiry, and equality of the complete remote text prefix to the canonical transcript. Reject incomplete, non-text, unexpected phase, annotated, tool or reasoning items and mismatches. The native response is root/standard/non-streaming, no persistent reasoning, no retries and no tools. A native turn includes the ID and one new user message; request metadata distinguishes turn ordinals for exact admission. Pass the same native context to the existing token-count preflight and use the distinct responses.create.conversation operation for RuleBook and atomic admission. Existing funding, fencing, canonical response persistence and provenance remain in place. A mismatched or incomplete returned response becomes an uncertain outcome. Direct and streaming paths reject native envelopes. The configured assistant's default remains stateless at OpenAI and canonical in CoMind.

The deterministic test invokes the installed OpenAI SDK (7.28.0) against an intercepted transport. It creates a synthetic conversation, sends two turns through the existing governed provider, reconstructs a replacement client, reads the remote prefix, checks native count and dispatch fencing, rejects scope drift, expired or missing grants and canonical divergence, blocks replay of a provider-completed/local-uncommitted turn, then deletes each item, reads back empty state and deletes the conversation. The fixture preserves the canonical transcript. This is not a real provider, real database restart, or independently verified provider-side deletion; no actual credential or paid API call is used.

## Activation gap and next action

No normal configured route builds the native Test binding today. The current database admission capabilities accept responses.create and/or agents.sessions.create, not the new native operation. Therefore a live change would require a separately verified native retention approval, actual scoped project/credential equality, durable exclusive owner/branch-to-provider binding and dispatch lease, fresh paginated readback under that lease, exact native create/read/delete/item-delete operation authority, and atomic funding for the native operation. The existing single-response and Agents-session grants must not be repurposed. Validate account/model eligibility and the behavior of conversation + store:false with synthetic data after those gates; reconcile every uncertain write without retry, and separately verify deletion, cost receipts, canonical persistence and origin delivery. An actual provider restart/interruption test is still required. No consumer ChatGPT or Codex integration is implied.

Rollback: leave native Test binding unset; revert the code slice if needed. No migration, hosted deployment, data transfer, credential change or new expenditure. No real data or secrets in this record.

Local acceptance: npm run build passed; npm test: 915 tests, 895 passed, 20 skipped, zero failures (2026-12-25). git diff --check passed.
