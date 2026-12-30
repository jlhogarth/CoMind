// #646: read-only boundary between #600's native observer and #643's
// authoritative Test admission/lease. No tool submission, release, or journal.
import { createHash } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{40}$/;
const nonempty = x => typeof x === 'string' && x.length > 0 && x.length <= 512;
const isUuid = x => typeof x === 'string' && uuid.test(x);
const isSha = x => typeof x === 'string' && sha.test(x);
const positive = x => Number.isSafeInteger(x) && x > 0;
const identityFields = [
  'task', 'origin', 'revision', 'request', 'grant', 'author_run', 'reviewer_run',
  'epoch', 'native_task_id', 'native_server_id', 'native_principal',
];
const timeFields = ['issued_at', 'expires_at', 'lease_expires_at'];
const hold = reason => ({ state: 'held', reason });

function checked(row, task, session, now) {
  if (!row || row.task !== task || !isUuid(task) || !isUuid(row.origin) ||
      !isUuid(row.request) || !isUuid(row.grant) || !isSha(row.revision) ||
      !positive(row.author_run) || !positive(row.reviewer_run) ||
      row.author_run === row.reviewer_run || !positive(row.epoch) ||
      !nonempty(row.native_task_id) || !nonempty(row.native_server_id) ||
      !nonempty(row.native_principal) || row.native_server_id !== session.serverId ||
      row.native_principal !== session.principal || row.scope !== 'test' ||
      row.state !== 'leased' || row.active !== true || row.revoked !== false ||
      row.paused !== false || !timeFields.every(k => Number.isSafeInteger(row[k])) ||
      !Number.isSafeInteger(now) || row.issued_at > now ||
      now >= row.expires_at || now >= row.lease_expires_at)
    return null;
  // Copy only the immutable readback and deadlines. No lease token or private
  // task body is transferred into the native observer or evidence.
  return Object.fromEntries([...identityFields, ...timeFields].map(k => [k, row[k]]));
}

function draftFrom(result) {
  if (!result || result.isError === true || !Array.isArray(result.content) ||
      result.content.length !== 1 || result.content[0]?.type !== 'text') return null;
  const body = result.content[0].text;
  // #643's existing work_private submit boundary, not a new output format.
  if (typeof body !== 'string' || body.trim().length === 0 ||
      body.length < 80 || body.length > 4000) return null;
  return body;
}

/**
 * The host supplies readBinding from its private enrolled canonical repository,
 * session from an authenticated connector (not request JSON), and observeNativeTask
 * from the #600 adapter. It must not expose these dependencies to untrusted tools.
 * Binding must already be durably registered by the owning broker before this
 * call; missing/uncertain mappings are held rather than submitting another tool.
 * A replacement lease requires an independently authorized binding readback.
 */
export async function recoverBoundNativeTask({
  task, session, readBinding, observeNativeTask, now = Date.now, signal,
  timeoutMs = 15_000,
}) {
  if (!session || !nonempty(session.serverId) || !nonempty(session.principal) ||
      typeof readBinding !== 'function' || typeof observeNativeTask !== 'function' ||
      !session.extension || !isUuid(task))
    return hold('unbound_recovery');
  const trustedSession = {
    serverId: session.serverId, principal: session.principal, extension: session.extension,
  };
  try {
    signal?.throwIfAborted();
    const before = checked(await readBinding(task), task, trustedSession, now());
    if (!before) return hold('no_current_exact_binding');
    const observed = await observeNativeTask(trustedSession.extension, before.native_task_id, {
      timeoutMs, signal, validateResult: result => draftFrom(result) !== null,
    });
    signal?.throwIfAborted();
    const after = checked(await readBinding(task), task, trustedSession, now());
    if (!after || [...identityFields, ...timeFields].some(k => before[k] !== after[k]))
      return hold('binding_changed_during_observation');
    if (!observed || observed.taskId !== before.native_task_id)
      return hold('mismatched_observation');
    if (observed.state === 'held') return hold('native_observation_held');
    if (observed.state === 'failed' || observed.state === 'cancelled')
      return { state: observed.state, task };
    const draft = observed.state === 'candidate' ? draftFrom(observed.result) : null;
    if (draft === null) return hold('invalid_candidate');
    return {
      state: 'candidate',
      // Only the existing author route may submit this draft with its own
      // atomic live lease check. No submit or review occurs here.
      draft,
      evidence: {
        ...Object.fromEntries(identityFields.map(k => [k, before[k]])),
        digest: createHash('sha256').update(draft, 'utf8').digest('hex'),
      },
    };
  } catch {
    return hold('reconciliation_required');
  }
}
