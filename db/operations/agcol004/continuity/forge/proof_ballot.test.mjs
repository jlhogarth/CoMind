import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {canonical, verifiedEnvelope, decision} from "./proof_ballot.ts";

test("frozen signed qualification verifies against pinned reviewer and fails changed message", async () => {
  const bytes = name => readFileSync(new URL(name, import.meta.url));
  const envelope = {message: bytes("qualification.json").toString("base64"),
    signature: Buffer.from(bytes("qualification.hex").toString().trim(),"hex").toString("base64")};
  const {signed} = await verifiedEnvelope(envelope);
  assert.equal(Object.keys(signed.final).length,42);
  await assert.rejects(verifiedEnvelope({...envelope,message:btoa("{}")}));
  await assert.rejects(verifiedEnvelope(null));
});

test("Python snapshot encoding preserves sorted nested keys and escaped Unicode", () => {
  assert.equal(canonical({evidence:[{z:"é",a:1}],brief:"😀"}),
    String.raw`{"brief":"\ud83d\ude00","evidence":[{"a":1,"z":"\u00e9"}]}`);
});

test("review is tied to all context fields, with fail and uncertainty both held", () => {
  const context = {task:"test",author:"author",reviewer:"reviewer",revision:"revision",
    source:"snapshot",qualification:"qualification",digest:"digest"};
  const findings = Object.fromEntries(["authority","action","status","evidence"].map(
    k => [k,{status:"PASS",reason:"synthetic"}]));
  const candidate = {...context,first:findings,final:structuredClone(findings)};
  assert.equal(decision(candidate, context).verdict,"ACCEPT");
  for (const key of Object.keys(context)) assert.throws(() => decision({...candidate,[key]:"changed"},context));
  for (const status of ["FAIL","UNCERTAIN"]) {
    candidate.final.status.status = status;
    assert.equal(decision(candidate,context).verdict,"HOLD");
  }
  assert.throws(() => decision({...candidate,first:{}},context));
  assert.throws(() => decision({...candidate,final:{}},context));
  assert.throws(() => decision({...candidate,author:"reviewer"},{...context,author:"reviewer"}));
});
