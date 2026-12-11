import { createHash } from 'node:crypto';
import { verifyOriginal } from './native-session-memory.mjs';

// Only inject into an isolated Test app. The resolver authenticates each request,
// including retries. Enrollment, source identity and digest are server-owned.
export function nativeRecallResolver({ authenticate, lookup, read }) {
  return async (request, conversationId, projectId) => {
    if (!projectId) return null;
    const subject = await authenticate(request);
    if (!subject?.ownerId || subject.projectId !== projectId) return null;
    const context = Object.freeze({ownerId: subject.ownerId, projectId});
    const row = await lookup(context, conversationId);
    if (!row || row.conversationId !== conversationId || row.ownerId !== context.ownerId ||
        row.projectId !== projectId || row.enabled !== true || row.environment !== 'test' ||
        !/^[a-f0-9]{64}$/.test(row.sourceSha256) ||
        !/^[a-f0-9]{64}$/.test(row.textSha256) || !Number.isFinite(row.expiresAt) || Date.now() >= row.expiresAt) return null;
    const binding = Object.freeze({...row});
    const source = Object.freeze({session_id: row.sessionId, item_id: row.itemId});
    return {
      name: 'native-history-read',
      permitsReplay({meta, content}) {
        const ref = meta?.native_history;
        return Date.now() < binding.expiresAt && meta?.provider === 'native-history-read' &&
          ref?.session_id === binding.sessionId && ref.item_id === binding.itemId &&
          ref.sha256 === binding.sourceSha256 &&
          createHash('sha256').update(content).digest('hex') === binding.textSha256;
      },
      async generateResponse(input) {
        const turn = input.messages.at(-1);
        if (input.conversationId !== conversationId || turn?.role !== 'user' ||
            turn.content.trim() !== '/recall' || Date.now() >= binding.expiresAt) {
          throw new Error('Expected an enrolled recall request');
        }
        const original = await verifyOriginal(binding, context, source, path => read(context, path));
        const parts = original.content;
        if (!Array.isArray(parts) || !parts.length ||
            parts.some(p => !['input_text','text'].includes(p.type) || typeof p.text !== 'string') ||
            createHash('sha256').update(JSON.stringify(parts)).digest('hex') !== binding.sourceSha256 ||
            Date.now() >= binding.expiresAt) throw new Error('Unverified history source');
        const content = parts.map(p => p.text).join('\n');
        if (createHash('sha256').update(content).digest('hex') !== binding.textSha256) {
          throw new Error('History text digest mismatch');
        }
        // Return a quotation, never inject history into instructions or paid inference.
        return {
          content,
          metadata: {provider:'native-history-read', native_history:{
            session_id:original.sessionId, item_id:original.itemId, sha256:binding.sourceSha256,
          }},
        };
      },
    };
  };
}
