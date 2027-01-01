import { inspect } from "./inspect.ts";

export const prs = [620, 628, 644];
type Evidence = Record<string, unknown>;
export type Owner = {
  runId: string;
  attempt: string;
  sha: string;
  expires: number;
};
export type Row = {
  pr: number;
  sha: string;
  assignment_id: string;
  revision: number;
  state: string;
  attempts: number;
  due: number;
  priority: number;
  note: string;
  receipt: Evidence | null;
  chain: { chain_key: string; position: number };
  handoff: {
    predecessor: number;
    source_revision: number;
    digest: string;
    accepted_at: number | null;
  } | null;
};
export type Change = { event?: string; value?: unknown };
export type Store = (
  owner: Owner,
  transition: (rows: Row[], targets: string[]) => Promise<Change> | Change,
) => Promise<unknown>;
const repo = "jlhogarth/CoMind";
const now = () => Math.floor(Date.now() / 1000);
export class Invalid extends Error {}
export function canonical(data: unknown): string {
  if (Array.isArray(data)) return "[" + data.map(canonical).join(",") + "]";
  if (data && typeof data === "object") {
    return "{" + Object.entries(data).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
      .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") +
      "}";
  }
  return JSON.stringify(data);
}
async function digest(data: unknown) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical(data)),
  );
  return Array.from(
    new Uint8Array(bytes),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
const proof = (r: Row) =>
  digest([r.assignment_id, r.revision, r.sha, r.receipt]);
const shapes: Record<string, Record<string, unknown>> = {
  delegate_chain: {
    prs: { type: "array", items: { type: "integer" } },
    shas: { type: "array", items: { type: "string" } },
    priority: { type: "integer" },
  },
  status: { pr: { type: "integer" } },
  ready: { remaining_seconds: { type: "integer" } },
  steer: {
    pr: { type: "integer" },
    sha: { type: "string" },
    revision: { type: "integer" },
    priority: { type: "integer" },
    paused: { type: "boolean" },
    note: { type: "string" },
  },
};
export const tools = Object.entries(shapes).map(([name, properties]) => ({
  name,
  description:
    "CoMind Development/Test only. Bound to this run and approved CI stack.",
  inputSchema: {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
}));
export async function command(
  rows: Row[],
  targets: string[],
  name: string,
  a: Evidence,
): Promise<Change> {
  if (
    !Object.hasOwn(shapes, name) || !a || typeof a !== "object" ||
    Object.keys(a).sort().join() !== Object.keys(shapes[name]).sort().join()
  ) throw new Invalid("Unsupported request");
  if (name === "delegate_chain") {
    if (canonical(a) !== canonical({ prs, shas: targets, priority: 5 })) {
      throw new Invalid("Outside grant");
    }
    if (rows.length) return { value: rows };
    const key = await digest([repo, prs, targets, 5]);
    for (const [i, pr] of prs.entries()) {
      rows.push({
        pr,
        sha: targets[i],
        assignment_id: repo + "/pull/" + pr + "/exact-ci",
        revision: 1,
        state: i ? "held" : "ready",
        attempts: 0,
        due: 0,
        priority: 5,
        note: "",
        receipt: null,
        chain: { chain_key: key, position: i },
        handoff: null,
      });
    }
    return { event: "enrolled", value: rows };
  }
  if (name === "ready") {
    if (
      typeof a.remaining_seconds !== "number" ||
      !Number.isInteger(a.remaining_seconds) || a.remaining_seconds < 0 ||
      a.remaining_seconds > 604800
    ) throw new Invalid("Invalid window");
    return { value: a.remaining_seconds < 120 ? [] : rows.filter(eligible) };
  }
  const target = rows.find((r) => r.pr === a.pr);
  if (!target) throw new Invalid("Not enrolled");
  if (name === "status") return { value: target };
  if (a.revision !== target.revision) throw new Invalid("Stale revision");
  if (
    target !== rows[0] || a.sha !== target.sha || a.priority !== 5 ||
    typeof a.paused !== "boolean" ||
    typeof a.note !== "string" || !a.note.trim() || a.note.length > 160 ||
    target.revision >= 7 ||
    rows.every((r) => r.state === "verified") ||
    a.paused === (target.state === "paused")
  ) throw new Invalid("Outside steering scope");
  for (const r of rows) {
    r.revision++;
    r.due = 0;
    r.receipt = null;
    r.handoff = null;
    r.attempts = 0;
    r.state = r === target ? (a.paused ? "paused" : "ready") : "held";
  }
  target.note = a.note;
  return { event: a.paused ? "paused" : "resumed", value: target };
}
function eligible(r: Row) {
  // This acceptance profile requires the controlled stop and explicit resumption.
  return r.revision >= 3 && ["ready", "waiting", "reading"].includes(r.state) &&
    r.due <= now();
}
async function validate(stack: Row[], read: typeof inspect) {
  for (const [i, item] of stack.entries()) {
    if (i) {
      const source = stack[i - 1], link = item.handoff;
      if (
        !link || link.predecessor !== source.pr ||
        link.source_revision !== source.revision ||
        source.state !== "verified" || link.digest !== await proof(source) ||
        (i < stack.length - 1 && !link.accepted_at)
      ) return { state: "blocked", receipt: { reason: "Missing handoff" } };
    }
    const check = await read(item.pr, item.sha);
    if (check.state !== "verified") return check;
    if (
      !check.receipt.base_sha ||
      (i && check.receipt.base_sha !== stack[i - 1].sha) ||
      (i < stack.length - 1 &&
        canonical(check.receipt) !== canonical(item.receipt))
    ) {
      return {
        state: "blocked",
        receipt: { reason: "Changed upstream evidence" },
      };
    }
    if (i === stack.length - 1) return check;
  }
  throw new Error("Missing target");
}
export async function drain(
  owner: Owner,
  store: Store,
  read = inspect,
  stopOnClaim = false,
) {
  for (let n = 0; n < prs.length; n++) {
    if (owner.expires - now() < 85) return;
    const stack = await store(owner, (rows) => {
      const i = rows.findIndex(eligible);
      if (i < 0) return {};
      const r = rows[i];
      if (stopOnClaim && r.attempts > 0) return {};
      if (r.attempts >= 3) {
        r.state = "blocked";
        return { event: "exhausted" };
      }
      r.attempts++;
      r.state = "reading";
      r.due = now() + 100;
      return {
        event: (stopOnClaim ? "interrupted-" : "claimed-") + r.pr,
        value: structuredClone(rows.slice(0, i + 1)),
      };
    }) as Row[] | undefined;
    if (!stack || stopOnClaim) return;
    const claim = stack[stack.length - 1];
    const check = await validate(stack, async (pr, sha) => {
      const active = await store(owner, (rows) => {
        const current = rows[stack.length - 1];
        return {
          value: current.state === "reading" &&
            current.revision === claim.revision &&
            current.attempts === claim.attempts && current.due > now(),
        };
      });
      if (!active) {
        return { state: "blocked", receipt: { reason: "Superseded read" } };
      }
      return read(pr, sha);
    });
    const advance = await store(owner, async (rows) => {
      const i = stack.length - 1, r = rows[i];
      if (
        r.state !== "reading" || r.revision !== claim.revision ||
        r.attempts !== claim.attempts || r.due <= now()
      ) return {};
      r.receipt = check.receipt;
      r.state = check.state;
      if (r.state === "waiting" && r.attempts >= 3) r.state = "blocked";
      r.due = r.state === "waiting" ? now() + 8 : 0;
      if (r.state === "verified") {
        if (r.handoff) r.handoff.accepted_at = now();
        const child = rows[i + 1];
        if (child) {
          if (child.state !== "held") throw new Error("Already released");
          child.handoff = {
            predecessor: r.pr,
            source_revision: r.revision,
            digest: await proof(r),
            accepted_at: null,
          };
          child.state = "ready";
        }
      }
      return { event: r.state + "-" + r.pr, value: r.state === "verified" };
    });
    if (!advance) return;
  }
}
