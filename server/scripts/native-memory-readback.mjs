// Read an enrolled synthetic Test source by its provider reference. No model calls.
import { verifyOriginal } from "../lib/native-session-memory.mjs";
import { verifyRecall } from "../lib/native-session-recall.mjs";
import { createHash } from "node:crypto";

const projectId = "proj_tfOEmAph5NxtoQSFYytn2QBa";
function required(name) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error("Missing " + name);
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  if (![2, 4].includes(args.length)) throw new Error("Supply source session/item and optionally recall session/user item");
  const [session_id, item_id, recallSession, recallUserItem] = args;
  if (!session_id || !item_id) throw new Error("Expected source session ID and item ID");
  const token = required("OPENAI_API_KEY");
  const ownerId = required("COMIND_TEST_OWNER_ID");
  const binding = {
    ownerId, projectId, enabled: true,
    historyStoreId: required("COMIND_TEST_HISTORY_STORE_ID"),
    memoryStoreId: required("COMIND_TEST_MEMORY_STORE_ID")
  };
  const read = async path => {
    const response = await fetch("https://api.openai.com/v1/agents" + path, {
      headers: { Authorization: "Bearer " + token, "OpenAI-Project": projectId, "OpenAI-Beta": "agents=v1" },
      redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error("Agents API returned HTTP " + response.status);
    return response.json();
  };
  if (recallSession) {
    const result = await verifyRecall(binding, { ownerId, projectId },
      { session_id, item_id, recall_user_item_id: recallUserItem }, recallSession, read);
    console.log(JSON.stringify(result));
    return;
  }
  const source = await verifyOriginal(binding, { ownerId, projectId }, { session_id, item_id }, read);
  const digest = createHash("sha256").update(JSON.stringify(source.content)).digest("hex");
  console.log(JSON.stringify({ projectId, sessionId: source.sessionId, itemId: source.itemId, contentSha256: digest }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
