// Same pinned Ed25519 SPKI as reviewer.pem in proof_signature.py. Never trust a request key.
const spki = "MCowBQYDK2VwAyEAdg34YXJWGN8s/PWoKHsKsZC8BjVIh40wSaNtF3nA0+I=";
const utf8 = new TextEncoder();
const fields = ["authority", "evidence", "action", "status"];

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

function decode(value: unknown) {
  if (typeof value !== "string" || value.length > 16000 || btoa(atob(value)) !== value)
    throw Error("invalid envelope");
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

async function sha(data: Uint8Array<ArrayBuffer>) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(bytes, x => x.toString(16).padStart(2, "0")).join("");
}

// Match Python fingerprint() for the snapshot's text, integer and JSON containers.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(k => canonical(k) + ":" + canonical(record[k])).join(",") + "}";
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw Error("ambiguous number");
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

export async function verifiedEnvelope(envelope: unknown) {
  if (!exact(envelope, ["message", "signature"])) throw Error("missing envelope");
  const data = decode(envelope.message), signature = decode(envelope.signature);
  const key = await crypto.subtle.importKey("spki", decode(spki), "Ed25519", false, ["verify"]);
  if (signature.length !== 64 || !await crypto.subtle.verify("Ed25519", key, signature, data))
    throw Error("unverified envelope");
  return {digest: await sha(data), signed: JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(data))};
}

type Context = {task:string, author:string, reviewer:string, revision:string, digest:string,
  qualification:string, source:string};

export function decision(signed: unknown, expected: Context) {
  if (expected.author === expected.reviewer ||
      !exact(signed, [...Object.keys(expected), "first", "final"]) ||
      Object.entries(expected).some(([k,v]) => signed[k] !== v)) throw Error("PROOF context mismatch");
  for (const phase of [signed.first, signed.final]) {
    if (!exact(phase, fields)) throw Error("missing findings");
    for (const row of Object.values(phase)) {
      if (!exact(row, ["status", "reason"]) || typeof row.status !== "string" ||
          !["PASS","FAIL","UNCERTAIN"].includes(row.status) || typeof row.reason !== "string" ||
          !row.reason.trim() || Array.from(row.reason.trim()).length > 1200) throw Error("invalid finding");
    }
  }
  const findings = signed.final as Record<string, {status:string,reason:string}>;
  return {findings, verdict: fields.every(k => findings[k].status === "PASS") ? "ACCEPT" : "HOLD"};
}

export async function verifyDecision(item: {task:string, author:string, body:string, digest:string,
  brief:string, evidence:unknown, ballot:unknown}, qualification:unknown, reviewer:string, revision:string) {
  const packet = await verifiedEnvelope(qualification);
  if (packet.signed.task !== item.task || item.digest !== await sha(utf8.encode(item.body)))
    throw Error("wrong review input");
  const ballot = await verifiedEnvelope(item.ballot);
  const source = await sha(utf8.encode(canonical({brief:item.brief, evidence:item.evidence})));
  return decision(ballot.signed, {task:item.task, author:item.author, reviewer, revision,
    digest:item.digest, qualification:packet.digest, source});
}
