import test from "node:test";
import assert from "node:assert/strict";
import { sessionRequest, verifyOriginal } from "../lib/native-session-memory.mjs";

const context = { ownerId: "synthetic-owner", projectId: "synthetic-project" };
const binding = { ...context, enabled: true, historyStoreId: "histstore_fixture", memoryStoreId: "memstore_fixture" };
const ref = { session_id: "s_fixture", item_id: "i_fixture" };

test("new sessions reuse explicitly enrolled stores and require no sandbox", () => {
  const request = sessionRequest(binding, context, "fixture-model", "synthetic input");
  assert.deepEqual(request.agent.tools.map(tool => tool.store_id).filter(Boolean), [binding.memoryStoreId, binding.historyStoreId]);
  assert.equal(request.environment.type, "none");
});
test("wrong owner, project and revoked enrollments fail before transport", async () => {
  for (const override of [{ ownerId: "other" }, { projectId: "other" }, { enabled: false }]) {
    const enrollment = { ...binding, ...override };
    assert.throws(() => sessionRequest(enrollment, context, "model", "input"));
    await assert.rejects(verifyOriginal(enrollment, context, ref, () => assert.fail("unexpected transport")), /enrollment/);
  }
});
test("rejects unenrolled session before requesting any items", async () => {
  const paths = [];
  await assert.rejects(verifyOriginal(binding, context, ref, path => {
    paths.push(path);
    return { data: [], has_more: false };
  }), /outside enrolled history/);
  assert.deepEqual(paths, ["/history_stores/histstore_fixture/sessions"]);
});
test("resolves original item after an empty paginated response", async () => {
  const pages = new Map([
    ["/history_stores/histstore_fixture/sessions", { data: [], has_more: true, next: "a/b" }],
    ["/history_stores/histstore_fixture/sessions?page=a%2Fb", { data: [{ id: ref.session_id }] }],
    ["/sessions/s_fixture/items", { data: [{ id: "first" }], has_more: true }],
    ["/sessions/s_fixture/items?after=first", { data: [{ id: ref.item_id, role: "user", type: "message", content: ["synthetic"] }] }]
  ]);
  assert.deepEqual(await verifyOriginal(binding, context, ref, path => pages.get(path)),
    { sessionId: ref.session_id, itemId: ref.item_id, content: ["synthetic"] });
});
