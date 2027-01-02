// Negative-path checks with an in-memory read-only query double. Never sign or dispatch.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {handle} from "./handler.ts";

const task = "11111111-1111-4111-8111-111111111111";
const read = name => readFileSync(new URL(name, import.meta.url));
const historical = {message: read("qualification.json").toString("base64"),
  signature: Buffer.from(read("qualification.hex").toString().trim(),"hex").toString("base64")};
const tampered = {...historical, message:btoa(JSON.stringify({task}))};

async function exercise(lane, action, qualification, fields={}) {
  const queries = [];
  const tx = async strings => {
    const sql = strings.join("?").trim();
    queries.push(sql);
    if (sql.startsWith("select") && sql.includes("from agcol004.forge_host_admission"))
      return [{task_id:task,run_id:"21",signed_ballot:null,qualification_envelope:qualification}];
    if (sql.startsWith("select p.body")) return [{body:"fixture",digest:"fixture",brief:"fixture",evidence:[]}];
    return [];
  };
  tx.json = x => x;
  const body = JSON.stringify({task,action,...fields});
  const req = new Request("https://test.invalid", {method:"POST",body,
    headers:{"content-type":"application/json","content-length":String(Buffer.byteLength(body))}});
  const response = await handle(req, {begin: fn=>fn(tx)},
    async () => ({lane,runId:"22",sha:"1".repeat(40)}),true);
  assert.ok(queries.every(q => q.startsWith("select")), "unexpected write or role switch");
  return {status:response.status,queries};
}

test("a stale or invalid signed qualification prevents reaching work scope on every author action", async () => {
  for (const action of ["interrupt","recover","submit"]) {
    for (const [qualification,status] of [[historical,403],[tampered,409],[null,409]]) {
      const result = await exercise("forge",action,qualification,{epoch:2,token:"fixture",draft:"x".repeat(80)});
      assert.equal(result.status,status);
      assert.equal(result.queries.length,2);
      assert.ok(result.queries.every(q => !q.includes("work_scope")));
    }
  }
});

test("ballot intake denies an author, another task and unauthorized lanes", async () => {
  for (const lane of ["forge","unknown"]) {
    const result = await exercise(lane,"ballot",historical);
    assert.ok([400,403].includes(result.status));
    assert.equal(result.queries.length,0);
  }
  const wrong = await exercise("proof","ballot",historical,{task:"other"});
  assert.equal(wrong.status,403);
  assert.equal(wrong.queries.length,1);
});

test("a mismatched qualification cannot be used to store a ballot or review", async () => {
  for (const action of ["ballot","review"]) {
    const result = await exercise("proof",action,historical,{ballot:historical});
    assert.equal(result.status,409);
    assert.equal(result.queries.length,3);
    assert.match(result.queries[0],/reviewer_run_id=\? and revision=\?/);
    assert.match(result.queries[0],/current_private_admission/);
    assert.match(result.queries[0],/for update/);
  }
});
