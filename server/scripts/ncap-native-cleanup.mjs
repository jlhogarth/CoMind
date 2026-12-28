import OpenAI from 'openai';
import { closePool, withConversationLock } from '../dist/db.js';
import { cleanNativeTestMirror } from '../dist/providers/ncap-native-cleanup.js';
import { nativeCredentialDigest } from '../dist/providers/ncap-native-runtime.js';

const {
  NODE_ENV, NCAP_TEST_CONVERSATION_ID: conversation, OPENAI_PAID_API_PROPOSAL_ID: proposal,
  NCAP_TEST_ORGANIZATION_ID: organization, NCAP_TEST_PROJECT_ID: project,
  OPENAI_API_KEY: key, NCAP_NATIVE_READBACK_API_KEY: readerKey,
  NCAP_NATIVE_CLEANUP_APPROVAL_REF: approval,
} = process.env;
if (NODE_ENV !== 'test' || !conversation || !proposal || !organization || !project ||
    !key || !readerKey || key === readerKey || !approval) {
  throw new Error('Cleanup requires separately approved Test scope and distinct readback credentials');
}

const options = { organization, project, baseURL: 'https://api.openai.com/v1',
  fetchOptions: { redirect: 'error' }, maxRetries: 0, timeout: 30000 };
const reader = new OpenAI({ ...options, apiKey: readerKey });
const writer = new OpenAI({ ...options, apiKey: key });

async function exists(fetchObject) {
  try {
    await fetchObject();
    return true;
  } catch (error) {
    if (error instanceof OpenAI.NotFoundError) return false;
    throw error;
  }
}

try {
  const locked = await withConversationLock(conversation, async (query) => {
    const journal = async (action, ids = null) => {
      const { rows } = await query(
        `SELECT * FROM comind.cm_ncap_native_test_cleanup(
          $1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text,$7::text,$8::text,$9::text[])`,
        [conversation, proposal, organization, project, nativeCredentialDigest(key),
          nativeCredentialDigest(readerKey), approval, action, ids]
      );
      if (rows.length !== 1) throw new Error('Cleanup returned ambiguous authority');
      return rows[0];
    };
    return cleanNativeTestMirror({
      read: () => journal('read'),
      seal: ids => journal('inventory', ids),
      verifyItems: ids => journal('items_verified', ids),
      finish: ids => journal('verified', ids),
    }, {
      conversationExists: id => exists(() => reader.conversations.retrieve(id)),
      itemExists: (id, item) => exists(() => reader.conversations.items.retrieve(item, { conversation_id: id })),
      async *listIds(id) {
        for await (const item of reader.conversations.items.list(id, { limit: 100 })) yield item.id;
      },
    }, {
      async deleteItem(id, item) {
        const result = await writer.conversations.items.delete(item, { conversation_id: id });
        if (result.id !== id) throw new Error('Item deletion result is ambiguous');
      },
      async deleteConversation(id) {
        const result = await writer.conversations.delete(id);
        if (result.id !== id || result.deleted !== true) throw new Error('Conversation deletion result is ambiguous');
      },
    });
  });
  if (!locked.acquired) throw new Error('Native Test conversation lease is busy');
  process.stdout.write(JSON.stringify(locked.value) + '\n');
} catch (error) {
  // Do not emit provider response bodies or authorization headers.
  process.stderr.write(`Native Test cleanup held (${error?.name ?? 'Error'}). Reconcile with the journal before retrying.\n`);
  process.exitCode = 1;
} finally {
  await closePool();
}
