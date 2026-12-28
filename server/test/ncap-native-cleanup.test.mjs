import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanNativeTestMirror } from '../dist/providers/ncap-native-cleanup.js';

function fixture() {
  let container = true;
  let ids = null;
  let itemsVerified = false;
  let finished = false;
  const items = new Set(['msg_fixture_one', 'msg_fixture_two']);
  const inventory = () => ({
    provider_conversation_id: 'conv_fixture', item_ids: ids, items_verified: itemsVerified,
  });
  const operations = [];
  const journal = {
    async read() { return inventory(); },
    async seal(items) { ids = items; operations.push('seal'); return inventory(); },
    async verifyItems(recorded) {
      assert.deepEqual(recorded, ids);
      itemsVerified = true;
      operations.push('items_verified');
      return inventory();
    },
    async finish(recorded) {
      assert.deepEqual(recorded, ids);
      assert.equal(container, false);
      finished = true;
      operations.push('verified');
      return inventory();
    },
  };
  const reader = {
    async conversationExists() { return container; },
    async itemExists(_, item) { return items.has(item); },
    async *listIds() { yield* items; },
  };
  const writer = {
    async deleteItem(_, item) { assert.equal(items.delete(item), true); operations.push(item); },
    async deleteConversation() { assert.equal(itemsVerified, true); container = false; operations.push('container'); },
  };
  return { journal, reader, writer, operations, items, finished: () => finished };
}

test('replacement cleanup reads a sealed inventory and skips already deleted items', async () => {
  const { journal, reader, writer, operations, finished } = fixture();
  await assert.rejects(cleanNativeTestMirror(journal, reader, {
    ...writer,
    async deleteItem(id, item) {
      await writer.deleteItem(id, item);
      throw new Error('interrupted after item deletion');
    },
  }), /interrupted/);
  assert.equal(finished(), false);
  assert.deepEqual(await cleanNativeTestMirror(journal, reader, writer),
    { provider_conversation_id: 'conv_fixture', verified_item_ids: ['msg_fixture_one', 'msg_fixture_two'] });
  assert.deepEqual(operations,
    ['seal', 'msg_fixture_one', 'msg_fixture_two', 'items_verified', 'container', 'verified']);
});

test('ambiguous container deletion resumes only from durable item absence evidence', async () => {
  const { journal, reader, writer, operations, finished } = fixture();
  await assert.rejects(cleanNativeTestMirror(journal, reader, {
    ...writer,
    async deleteConversation(id) {
      await writer.deleteConversation(id);
      throw new Error('interrupted after container deletion');
    },
  }), /interrupted/);
  await cleanNativeTestMirror(journal, reader, writer);
  assert.equal(finished(), true);
  assert.equal(operations.filter(op => op === 'container').length, 1);
});

test('unexpected provider absence and failed item readback block container cleanup', async () => {
  const { journal, reader, writer, operations } = fixture();
  await assert.rejects(cleanNativeTestMirror(journal, {
    ...reader, async conversationExists() { return false; },
  }, writer), /before item deletion was verified/);
  await assert.rejects(cleanNativeTestMirror(journal, reader, {
    ...writer, async deleteItem() {},
  }), /Item deletion readback failed/);
  assert.deepEqual(operations, ['seal']);
});
