# CFR-002D Console replay verification

CFR-002D uses [issue #473](https://github.com/jlhogarth/CoMind/issues/473) and [draft PR #474](https://github.com/jlhogarth/CoMind/pull/474). This T1 slice extends the protected replay at `8725ae202c2b566517bbd7d38bdf4393c7fee4e8` with an operator-facing reader. A replay target is a conversation UUID and a generation UUID. The Console reads the same-origin CFR endpoint and sends only the cursor it has validated in memory. It verifies generation identity and contiguous receipts before displaying them. An outage keeps the confirmed prefix available in the current view. Denial clears the view. Reload starts with an empty display.

## Acceptance

The Console browser harness uses an isolated loopback Console and the existing Fastify reader over file-backed PostgreSQL 17.5. The harness passes a fixture-issued identity to the actual reader. The browser loads the original decision at cursor 0, retains it during the reader outage at cursor 1, reads the saved evidence at cursor 1 after restart, and receives no new events after cursor 3. The other authenticated fixture owner is denied at cursor 3. Reload with the original owner's fresh session reconstructs the three receipts from cursor 0. Independent database readback checks four immutable capture rows and zero replay writes. The associated decision test requests independent review while preserving the original decision. The proof uses synthetic traffic and an iPhone 15 touch profile.

Run on Node.js 24 with the server and Console lockfiles installed. Build both packages, then start the Console on loopback. In `server`, install the Playwright Chromium browser and run the proof.

```sh
npx playwright install chromium
CFR_002D_CONSOLE_TEST_ORIGIN=http://127.0.0.1:4174 node --test test/cfr-002d-protected-replay.test.mjs
```

The hosted gate requires a protected CoMind Chat Test origin for the draft, the scoped replay binding, and a second authenticated Test identity. Its evidence is real phone sign-in and reload, an independently checked replay cursor, durable source rows, and denial of the unrelated identity. Hosted OAuth and operator disposition require that evidence. Fixups stay on the existing branch. Rollback is a revert of this reader slice.
