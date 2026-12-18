import {
  canonical,
  command,
  drain,
  Invalid,
  type Owner,
  type Row,
  type Store,
} from "./engine.ts";
import type { inspect } from "./inspect.ts";

// Synthetic enrollment and provider reads. No network, credentials or database.
const prs = [620, 628, 644];
const shas = ["a", "b", "c"].map((c) => c.repeat(40));
const grant = { prs, shas, priority: 5 };
const owner: Owner = {
  runId: "101",
  attempt: "2",
  sha: "e".repeat(40),
  expires: Math.floor(Date.now() / 1000) + 295,
};
const steering = (revision: number, paused: boolean) => ({
  revision,
  paused,
  pr: prs[0],
  sha: shas[0],
  priority: 5,
  note: paused ? "Fixture stop" : "Fixture resume",
});

function equal(actual: unknown, expected: unknown) {
  if (canonical(actual) !== canonical(expected)) {
    throw new Error(
      "Expected " + canonical(expected) + ", got " + canonical(actual),
    );
  }
}

async function rejects(call: Promise<unknown>) {
  try {
    await call;
  } catch (error) {
    if (error instanceof Invalid) return;
    throw error;
  }
  throw new Error("Expected a scope or revision rejection");
}

function fixture() {
  const rows: Row[] = [];
  const events: string[] = [];
  const reads: number[] = [];
  // Serialize transitions like SELECT FOR UPDATE, with provider reads outside
  // the transaction. A thrown or read-only transition cannot mutate the journal.
  let lock = Promise.resolve();
  const store: Store = (caller, transition) => {
    const operation = lock.then(async () => {
      equal(caller, owner);
      const draft = structuredClone(rows);
      const change = await transition(draft, [...shas]);
      if (change.event) {
        rows.splice(0, rows.length, ...draft);
        events.push(change.event);
      }
      return structuredClone(change.value);
    });
    lock = operation.then(() => {}, () => {});
    return operation;
  };
  const call = (name: string, args: Record<string, unknown>) =>
    store(owner, (draft, targets) => command(draft, targets, name, args));
  const enroll = () => call("delegate_chain", grant);
  const start = async () => {
    await enroll();
    await call("steer", steering(1, true));
    await call("steer", steering(2, false));
  };
  const read: typeof inspect = (pr, sha) => {
    const i = prs.indexOf(pr);
    equal(sha, shas[i]);
    reads.push(pr);
    return Promise.resolve({
      state: "verified",
      receipt: {
        repository: "jlhogarth/CoMind",
        pr,
        sha,
        base_sha: shas[i - 1] ?? "d".repeat(40),
        runs: [{
          run: "https://github.com/jlhogarth/CoMind/actions/runs/" + pr,
          attempt: 1,
          name: "CI",
          status: "completed",
          conclusion: "success",
        }],
      },
    });
  };
  const run = (reader: typeof inspect = read) => drain(owner, store, reader);
  return { rows, events, reads, store, call, enroll, start, read, run };
}

Deno.test("explicit stop and resume gate the first read, then two consumers reconcile the stack once", async () => {
  const x = fixture();
  await Promise.all([x.enroll(), x.enroll()]);
  await x.run();
  equal(x.events, ["enrolled"]);
  await x.call("steer", steering(1, true));
  await x.enroll();
  await x.run();
  equal(x.reads, []);
  equal(x.rows.map((r) => r.state), ["paused", "held", "held"]);
  await x.call("steer", steering(2, false));
  equal(await x.call("ready", { remaining_seconds: 119 }), []);
  equal(await x.call("ready", { remaining_seconds: 120 }), [x.rows[0]]);
  await Promise.all([x.run(), x.run()]);
  equal(x.reads, [620, 620, 628, 620, 628, 644]);
  equal(
    x.rows.map((r) => [r.state, r.revision, r.attempts]),
    prs.map(() => ["verified", 3, 1]),
  );
  for (const i of [1, 2]) {
    const link = x.rows[i].handoff;
    equal(link?.predecessor, prs[i - 1]);
    equal(link?.source_revision, 3);
    equal(/^[0-9a-f]{64}$/.test(link?.digest ?? ""), true);
    equal(Boolean(link?.accepted_at), true);
  }
  equal(await x.call("status", { pr: 644 }), x.rows[2]);
  const before = structuredClone(x.rows);
  await x.enroll();
  await x.run();
  await rejects(x.call("steer", steering(3, true)));
  equal(await x.call("ready", { remaining_seconds: 120 }), []);
  equal(x.rows, before);
  equal(x.events, [
    "enrolled",
    "paused",
    "resumed",
    "claimed-620",
    "verified-620",
    "claimed-628",
    "verified-628",
    "claimed-644",
    "verified-644",
  ]);
});

Deno.test("deny unrelated PRs, off-grant commands, stale revisions and expired claim windows", async () => {
  const x = fixture();
  await rejects(x.call("delegate_chain", { ...grant, prs: [620, 628, 649] }));
  await rejects(
    x.call("delegate_chain", { ...grant, shas: [...shas].reverse() }),
  );
  await rejects(x.call("delegate_chain", { ...grant, priority: 9 }));
  await x.start();
  await rejects(x.call("status", { pr: 649 }));
  await rejects(
    x.call("steer", { ...steering(3, true), pr: 628, sha: shas[1] }),
  );
  await rejects(x.call("steer", steering(1, true)));
  await rejects(x.call("steer", { ...steering(3, true), sha: shas[2] }));
  await rejects(x.call("status", { pr: 620, extra: true }));
  await drain({ ...owner, expires: 0 }, x.store, x.read);
  equal(x.events, ["enrolled", "paused", "resumed"]);
  equal(x.reads, []);
});

Deno.test("pause while the provider read is in flight fences the stale result", async () => {
  const x = fixture();
  await x.start();
  await x.run(async (pr, sha) => {
    const result = await x.read(pr, sha);
    await x.run(); // another consumer cannot steal an active claim
    await x.call("steer", steering(3, true));
    return result;
  });
  equal(x.rows.map((r) => r.state), ["paused", "held", "held"]);
  equal(
    x.rows.every((r) => r.revision === 4 && !r.receipt && !r.handoff),
    true,
  );
  equal(x.reads, [620]);
  await x.call("steer", steering(4, false));
  await x.run();
  equal(x.rows.every((r) => r.state === "verified" && r.revision === 5), true);
});

Deno.test("root pause fences either child, clears earlier receipts and preserves a final resume", async () => {
  const x = fixture();
  await x.start();
  for (const [child, revision] of [[628, 3], [644, 5]]) {
    await x.run(async (pr, sha) => {
      const result = await x.read(pr, sha);
      if (pr === child) {
        equal(x.rows[0].state, "verified");
        equal(x.rows.find((r) => r.pr === child)?.state, "reading");
        await x.call("steer", steering(revision, true));
      }
      return result;
    });
    equal(x.rows.map((r) => r.state), ["paused", "held", "held"]);
    equal(x.rows.every((r) => !r.receipt && !r.handoff), true);
    await x.call("steer", steering(revision + 1, false));
  }
  await rejects(x.call("steer", steering(7, true)));
  await x.run();
  equal(x.rows.every((r) => r.revision === 7 && r.state === "verified"), true);
});

Deno.test("changed predecessor evidence or wrong stack base prevents acceptance and release", async () => {
  for (const drift of ["prior receipt", "base"]) {
    const x = fixture();
    await x.start();
    await x.run(async (pr, sha) => {
      const result = await x.read(pr, sha);
      if (drift === "prior receipt" && x.reads.length === 2) {
        result.receipt.runs = [];
      }
      if (drift === "base" && pr === 628) result.receipt.base_sha = shas[2];
      return result;
    });
    equal(x.rows.map((r) => r.state), ["verified", "blocked", "held"]);
    equal(x.rows[1].handoff?.accepted_at, null);
    equal(x.rows[2].handoff, null);
    equal(x.reads, drift === "base" ? [620, 620, 628] : [620, 620]);
  }
});

Deno.test("a timed-out worker cannot publish and a tampered offer cannot run a successor", async () => {
  const x = fixture();
  await x.start();
  await x.run(async (pr, sha) => {
    const result = await x.read(pr, sha);
    x.rows[0].due = 0; // simulate lease expiry after the request
    return result;
  });
  equal(x.rows[0].state, "reading");
  equal(x.rows[0].receipt, null);
  const damaged: Store = (o, transition) =>
    x.store(o, async (rows, targets) => {
      const change = await transition(rows, targets);
      if (change.event === "verified-620" && rows[1].handoff) {
        rows[1].handoff.digest = "0".repeat(64);
      }
      return change;
    });
  await drain(owner, damaged, x.read);
  equal(x.rows[0].attempts, 2);
  equal(x.rows[1].receipt?.reason, "Missing handoff");
  equal(x.rows[1].handoff?.accepted_at, null);
  equal(x.reads, [620, 620, 620]);
});

Deno.test("a transient read backs off and exhausts its three-claim budget", async () => {
  const x = fixture();
  await x.start();
  const wait: typeof inspect = () =>
    Promise.resolve({
      state: "waiting",
      receipt: { reason: "Fixture unavailable" },
    });
  for (const state of ["waiting", "waiting", "blocked"]) {
    x.rows[0].due = 0;
    await x.run(wait);
    equal(x.rows[0].state, state);
  }
  await x.run();
  equal(x.rows[0].attempts, 3);
  equal(x.rows[1].handoff, null);
  equal(x.reads, []);
});

Deno.test("an upstream pause during a recheck stops the next provider inspection", async () => {
  const x = fixture();
  await x.start();
  await x.run(async (pr, sha) => {
    if (x.reads.length === 1) await x.call("steer", steering(3, true));
    return x.read(pr, sha);
  });
  equal(x.reads, [620, 620]);
  equal(x.rows.map((r) => r.state), ["paused", "held", "held"]);
});

Deno.test("temporary interruption entry persists just one claim without a provider call", async () => {
  const x = fixture();
  await x.start();
  await drain(owner, x.store, x.read, true);
  equal(x.rows[0].state, "reading");
  equal(x.reads, []);
  x.rows[0].due = 0;
  await drain(owner, x.store, x.read, true);
  equal(x.rows[0].attempts, 1);
  equal(x.reads, []);
  await x.run();
  equal(x.events.slice(3), [
    "interrupted-620",
    "claimed-620",
    "verified-620",
    "claimed-628",
    "verified-628",
    "claimed-644",
    "verified-644",
  ]);
  equal(x.rows.map((r) => r.attempts), [2, 1, 1]);
});
