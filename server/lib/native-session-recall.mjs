import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyOriginal } from './native-session-memory.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
function messageText(item) {
  assert.ok(Array.isArray(item.content) && item.content.length > 0);
  return item.content.map(part => {
    assert.ok(['input_text', 'output_text', 'text'].includes(part.type));
    assert.equal(typeof part.text, 'string');
    return part.text;
  }).join('\n');
}

// Both item lists come from the enrolled provider transport. Each canary uses
// a fresh random 128-bit marker and exactly one user message per session.
export async function verifyRecall(binding, context, source, recallSession, read) {
  assert.notEqual(source.session_id, recallSession);
  const original = await verifyOriginal(binding, context, source, read);
  const seed = messageText(original);
  const markers = seed.match(/\bCM632-[0-9a-f]{32}\b/g);
  assert.equal(markers?.length, 1, 'Expected exactly one synthetic source marker');
  const marker = markers[0];
  assert.match(recallSession, /^[A-Za-z0-9_-]+$/);
  // Resolve membership before loading the second session's content.
  const question = await verifyOriginal(binding, context, {
    session_id: recallSession, item_id: source.recall_user_item_id
  }, read);
  assert.ok(!messageText(question).includes(marker), 'Recall input contains the marker');
  const page = await read('/sessions/' + recallSession + '/items?order=asc&limit=100');
  assert.ok(Array.isArray(page.data) && page.has_more === false, 'Incomplete recall transcript');
  const users = page.data.filter(item => item.role === 'user');
  assert.equal(users.length, 1);
  assert.equal(users[0].id, question.itemId);
  assert.equal(messageText(users[0]), messageText(question));
  const start = page.data.indexOf(users[0]);
  const calls = new Set();
  let evidence;
  for (const item of page.data.slice(start + 1)) {
    if (item.type === 'function_call' && typeof item.call_id === 'string' &&
        (item.name === 'history.search' || (item.namespace === 'history' && item.name === 'search'))) {
      calls.add(item.call_id);
    }
    if (item.type === 'function_call_output' && item.status === 'completed' && calls.has(item.call_id)) {
      for (const part of item.output) {
        if (typeof part.text !== 'string') continue;
        const hits = JSON.parse(part.text).hits;
        if (hits?.some(hit => hit.ref?.session_id === original.sessionId &&
            hit.ref?.item_id === original.itemId && hit.snippet?.includes(marker))) evidence = item.call_id;
      }
    }
    if (evidence && item.role === 'assistant' && item.type === 'message' &&
        item.status === 'completed' && messageText(item).includes(marker)) {
      return { sourceSession: original.sessionId, sourceItem: original.itemId,
        recallSession, answerItem: item.id, historyCall: evidence,
        sourceSha256: digest(JSON.stringify(original.content)), markerSha256: digest(marker) };
    }
  }
  throw new Error('Missing source-linked history retrieval followed by a matching answer');
}
