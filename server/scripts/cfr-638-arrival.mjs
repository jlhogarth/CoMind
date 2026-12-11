// Private Test worker. The owner supplies a complete, approved CHIST export.
// No chat login, browser collection, synthetic live rows or transcript output.
import { createHash } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { lstat, mkdtemp, copyFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { analyzeChatGptConversation } from '../dist/archive/chatgpt-export.js';
import { prepareChatGptExport, readChatGptConversationValues } from '../dist/archive/chatgpt-export-scan.js';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;
function requireTrue(ok) { if (!ok) throw Error('CFR-638 validation failed'); }

export function testTarget(raw) {
  const u = new URL(raw);
  requireTrue(['postgres:', 'postgresql:'].includes(u.protocol) &&
    u.hostname === 'db.sbgfuanxiqepcoboxzcl.supabase.co' && u.pathname === '/postgres' &&
    (!u.port || u.port === '5432') && !u.hash && u.search === '?sslmode=verify-full' &&
    u.username && !['postgres','service_role'].includes(decodeURIComponent(u.username)));
}

export function checkTurns(value, id, marker) {
  requireTrue(uuid.test(id) && uuid.test(marker));
  const a = analyzeChatGptConversation(value);
  requireTrue(a?.status === 'PASS' && a.sourceConversationId === id &&
    (!value.conversation_id || value.conversation_id === id));
  const nodes = new Map(a.nodes.map(n => [n.sourceNodeId, n]));
  const seen = new Set(), ids = new Set(), turns = [];
  let key = a.currentNodeId;
  while (key) {
    const node = nodes.get(key);
    requireTrue(node && !seen.has(key));
    seen.add(key);
    const m = node.rawNode.message;
    if (['user','assistant'].includes(node.role) && !m.metadata?.is_visually_hidden_from_conversation &&
        (!m.recipient || m.recipient === 'all') && (!m.channel || m.channel === 'final')) {
      requireTrue(node.sourceMessageId && !ids.has(node.sourceMessageId) && node.createdAt &&
        m.status === 'finished_successfully' && m.content?.content_type === 'text' &&
        m.content.parts?.length === 1);
      ids.add(node.sourceMessageId);
      turns.unshift([node.role, m.content.parts[0]]);
    }
    key = node.parentSourceNodeId;
  }
  const expected = ['A','B'].flatMap(x => [
    ['user', 'CoMind CFR-638 test ' + marker + ' ' + x + '. Reply only with ACK-' + x + '. Do not use tools or save a memory.'],
    ['assistant','ACK-' + x]
  ]);
  requireTrue(JSON.stringify(turns) === JSON.stringify(expected));
  return a.rawSourceHash;
}

export async function arrive({file, sha, id, marker}, commit) {
  requireTrue(digest.test(sha) && uuid.test(id) && uuid.test(marker));
  const stat = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!stat) return {state:'awaiting_export'};
  requireTrue(stat.isFile() && !(stat.mode & 0o077) && stat.uid === process.getuid());
  const dir = await mkdtemp(join(tmpdir(), 'cfr638-'));
  try {
    const path = join(dir, 'source.zip');
    await copyFile(file, path, constants.COPYFILE_EXCL);
    await chmod(path, 0o400);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    requireTrue(hash.digest('hex') === sha);
    let rawHash;
    const prepared = await prepareChatGptExport(path);
    try {
      requireTrue(prepared.sourceArchiveSha256 === sha);
      for (const f of prepared.conversationFiles) {
        for await (const v of readChatGptConversationValues(f.absolutePath)) {
          if (v?.id !== id && v?.conversation_id !== id) continue;
          requireTrue(!rawHash);
          rawHash = checkTurns(v, id, marker);
        }
      }
    } finally { await prepared.cleanup(); }
    requireTrue(rawHash);
    if (!commit) return {state:'export_verified', turns:4};
    return await commit(path, id, rawHash);
  } finally { await rm(dir, {recursive:true, force:true}); }
}

async function apply(path, id, rawHash) {
  const env = process.env;
  testTarget(env.CHATGPT_ARCHIVE_DATABASE_URL);
  testTarget(env.CHATGPT_RECONCILIATION_DATABASE_URL);
  const stream = env.CFR_STREAM_KEY?.trim();
  requireTrue(stream && env.CFR_APPROVED_FULL_EXPORT_SHA256 === env.CFR_SHA256);
  env.COMIND_DATABASE_PURPOSE = 'chatgpt_archive';
  const db = await import('../dist/db.js');
  try {
    await db.prepareArchiveDatabaseSession();
    const {ingestChatGptDifferentialExport} = await import('../dist/archive/chatgpt-differential-ingest.js');
    const baseline = await db.pool.query(`select 1 from comind.cm_archive_stream s
      where source_identity_key=$1 and exists (select 1 from comind.cm_archive_checkpoint c
        where c.archive_stream_id=s.archive_stream_id)`, [stream]);
    requireTrue(baseline.rowCount === 1);
    env.COMIND_DATABASE_PURPOSE = 'chatgpt_reconciliation';
    const rec = await import('../dist/archive/reconciliation-db.js');
    try {
      await rec.prepareReconciliationDatabaseSession();
      const {reconcileArchiveConversation} = await import('../dist/archive/chatgpt-live-reconcile-store.js');
      env.COMIND_DATABASE_PURPOSE = 'chatgpt_archive';
      const r = await ingestChatGptDifferentialExport({sourceIdentityKey:stream,inputPath:path});
      requireTrue(r.status === 'PASS' && r.checkpointId && digest.test(r.receiptSha256));
      // An unchanged conversation may belong to an earlier observation import.
      const result = await db.pool.query(`select o.import_id from comind.cm_archive_checkpoint c
        join comind.cm_archive_snapshot_conversation s using(import_id)
        join comind.cm_archive_conversation_observation o on o.import_id=s.observation_import_id
          and o.source_conversation_id=s.source_conversation_id and o.raw_source_hash=s.raw_source_hash
        where c.checkpoint_id=$1 and c.import_id=$2 and s.source_conversation_id=$3
          and s.present and s.raw_source_hash=$4`, [r.checkpointId,r.importId,id,rawHash]);
      requireTrue(result.rowCount === 1);
      env.COMIND_DATABASE_PURPOSE = 'chatgpt_reconciliation';
      const receipt = await reconcileArchiveConversation(result.rows[0].import_id, id);
      requireTrue(digest.test(receipt.receiptSha256));
      return {state:'archive_receipt',turns:4,liveCaptureVerified:false,
        importDigest:r.receiptSha256,reconciliationDigest:receipt.receiptSha256,
        classification:receipt.result,reused:receipt.reused};
    } finally { await rec.closeReconciliationPool(); }
  } finally { await db.closePool(); }
}

if (import.meta.main) {
  process.umask(0o077);
  try {
    const e = process.env;
    const mode = process.argv[2];
    requireTrue(['--check','--apply'].includes(mode) && process.argv.length === 3);
    const attempts = Number(e.CFR_ATTEMPTS ?? 1);
    requireTrue(Number.isInteger(attempts) && attempts >= 1 && attempts <= 1440);
    for (let i=0; i<attempts; i++) {
      if (i) await delay(120000);
      const result = await arrive({file:e.CFR_FILE,sha:e.CFR_SHA256,id:e.CFR_THREAD,marker:e.CFR_MARKER},
        mode === '--apply' ? apply : undefined);
      if (result.state !== 'awaiting_export') { console.log(JSON.stringify(result)); break; }
      if (i === attempts-1) { console.log(JSON.stringify(result)); process.exitCode=2; }
    }
  } catch { console.error('CFR-638 stopped. Inspect private input, preflight and durable receipts before retry.'); process.exitCode=1; }
}
