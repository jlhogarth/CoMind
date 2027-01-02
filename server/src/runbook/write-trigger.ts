import { createHash } from 'node:crypto';
import { planApprovalInterruption } from '../continuous-excellence/approval-interruption.js';
import type { ReadEvidence, WriteJournal, WriteOperation } from './write-journal.js';

export interface WriteSnapshot {
  revision: string;
  tabIds: string[];
  tabText: string[];
  readBlocker?: ReadEvidence['blocker'];
}

export type ProviderWrite =
  | { state: 'accepted' }
  | { state: 'refused' | 'uncertain'; reason: string; status?: number };

export interface RunBookWriter {
  read(volumeId: string): Promise<WriteSnapshot>;
  append(target: { volumeId: string; tabId: string; revision: string; entry: string }): Promise<ProviderWrite>;
}

export interface WriteRequest {
  mode: 'append' | 'retry' | 'reconcile';
  operationId: string;
  ownerRef: string;
  payloadRef: string;
  volumeId: string;
  tabId: string;
  text: string;
}

export type WriteResult =
  | { state: 'saved' | 'reconciled' | 'busy' }
  | { state: 'refused' | 'uncertain'; reason: string };

const retryableReasons = new Set(['append_pending', 'readback_unavailable', 'acknowledgment_unknown', 'revision_conflict']);

function entryText(text: string, marker: string, end: string) {
  const body = text.replaceAll('\r\n', '\n').trim();
  if (!body || Buffer.byteLength(body) > 64_000 || /[\x00-\x08\x0b-\x1f\x7f\uE000-\uF8FF]/u.test(body)
    || Buffer.from(body).toString('utf8') !== body || body.includes('RUNBOOK-OP:')) {
    throw new Error('Invalid RunBook entry text');
  }
  return `${marker}\n${body}\n${end}`;
}

function unavailable(target: ReadEvidence['target'], volumeId: string, tabId: string): ReadEvidence {
  return { kind: 'unavailable', target, volumeId, tabId, revision: null, revisionDigest: null, starts: 0, ends: 0, exact: 0 };
}

function observe(snapshot: WriteSnapshot, wantedTab: string, marker: string, end: string, entry: string,
  target: ReadEvidence['target'], volumeId: string): ReadEvidence {
  const revision = typeof snapshot.revision === 'string' && snapshot.revision ? snapshot.revision : null;
  const evidence = { ...unavailable(target, volumeId, wantedTab),
    // Keep a strictly bounded opaque revision in the private journal. Hash all revisions
    // for comparison; never store malformed or arbitrary provider strings verbatim.
    revision: revision && /^[A-Za-z0-9_-]{1,256}$/.test(revision) ? revision : null,
    revisionDigest: revision ? createHash('sha256').update(revision).digest('hex') : null,
  };
  if (snapshot.readBlocker) return { ...evidence, blocker: snapshot.readBlocker };
  if (!revision || snapshot.tabIds.length !== snapshot.tabText.length
    || new Set(snapshot.tabIds).size !== snapshot.tabIds.length || !snapshot.tabIds.includes(wantedTab)) return evidence;
  const count = (needle: string) => snapshot.tabText.reduce((n, tab) => n + tab.split(needle).length - 1, 0);
  const starts = count(marker), ends = count(end), exact = count(entry);
  const text = snapshot.tabText[snapshot.tabIds.indexOf(wantedTab)];
  const kind: ReadEvidence['kind'] = !starts && !ends ? 'absent'
    : starts !== ends ? 'incomplete_markers'
    : starts > 1 ? (exact === starts ? 'duplicate_exact' : 'duplicate_divergent')
    : exact === 1 ? (text.includes(entry) ? 'present' : 'wrong_tab')
    : 'divergent_content';
  return { ...evidence, kind, starts, ends, exact };
}

function conflict(evidence: ReadEvidence) {
  return !['present', 'absent', 'unavailable'].includes(evidence.kind);
}

export async function triggerRunBookWrite(
  request: WriteRequest, provider: RunBookWriter, journal: WriteJournal,
): Promise<WriteResult> {
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(request.operationId)
    || !/^[A-Za-z0-9_-]{1,160}$/.test(request.volumeId) || !/^[A-Za-z0-9_.-]{1,160}$/.test(request.tabId)
    || ![request.ownerRef, request.payloadRef].every(ref => /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,255}$/.test(ref))) {
    throw new Error('Invalid RunBook operation, target, or reference');
  }
  const marker = `[RUNBOOK-OP:${request.operationId}]`;
  const end = `[/RUNBOOK-OP:${request.operationId}]`;
  const entry = entryText(request.text, marker, end);
  const op: WriteOperation = {
    operation_id: request.operationId, owner_ref: request.ownerRef, payload_ref: request.payloadRef,
    payload_digest: createHash('sha256').update(entry).digest('hex'),
    volume_id: request.volumeId, tab_id: request.tabId,
  };

  return journal.withOperation<WriteResult>(op, async (slot, created) => {
    const { record } = slot;
    const hold = async (reason: string, state: 'refused' | 'uncertain' = 'uncertain', evidence?: ReadEvidence, attempts = record.attempts) => {
      await slot.update(state, reason, attempts, undefined, undefined, evidence);
      return { state, reason };
    };
    if (record.payload_digest !== op.payload_digest
      || record.owner_ref !== op.owner_ref || record.payload_ref !== op.payload_ref) {
      return { state: 'refused', reason: 'operation_identity_conflict' };
    }
    const originalTarget = record.volume_id === op.volume_id && record.tab_id === op.tab_id;
    if (record.state === 'resolved') return { state: 'reconciled' };
    if (!originalTarget && request.mode !== 'reconcile') {
      return { state: 'refused', reason: 'active_destination_changed' };
    }
    if (created && request.mode !== 'append') {
      await slot.clear();
      return { state: 'refused', reason: 'no_pending_operation' };
    }
    const readUnavailable = (evidence = unavailable('original', record.volume_id, record.tab_id)) => {
      if (record.attempts >= 2 && (!record.reason || retryableReasons.has(record.reason))) {
        return hold('retry_exhausted_readback_unavailable', 'uncertain', evidence);
      }
      if (record.reason && !retryableReasons.has(record.reason)) {
        return hold(record.reason, record.state === 'refused' ? 'refused' : 'uncertain', evidence);
      }
      return hold('readback_unavailable', 'uncertain', evidence);
    };

    let snapshot: WriteSnapshot;
    try {
      snapshot = await provider.read(record.volume_id);
    } catch {
      return readUnavailable();
    }
    const observation = observe(snapshot, record.tab_id, marker, end, entry, 'original', record.volume_id);
    if (observation.kind === 'present') {
      if (created || (!record.attempts && !record.first_failure)) await slot.clear();
      else {
        if (!record.first_failure) await slot.update('uncertain', 'acknowledgment_unknown', record.attempts);
        await slot.update('resolved', 'verified_present', record.attempts, undefined, undefined, observation);
      }
      return { state: 'reconciled' };
    }
    if (conflict(observation)) return hold('marker_conflict_' + observation.kind, 'refused', observation);
    if (observation.kind === 'unavailable') return readUnavailable(observation);
    if (record.attempts >= 2) return hold('retry_exhausted_absent', 'uncertain', observation);

    if (request.mode === 'reconcile') {
      // A confirmed single refusal can be resolved by evidence of an authorized
      // recovery in the successor. An unknown outcome still belongs to its first target.
      if (!originalTarget && record.state === 'refused' && record.attempts === 1
        && ['provider_refusal', 'active_destination_not_ready'].includes(record.first_failure ?? '')
        && (record.reason === record.first_failure
          || ['active_destination_not_ready', 'successor_readback_unavailable', 'successor_verified_absent'].includes(record.reason ?? '')
          || record.reason?.startsWith('successor_marker_conflict_'))) {
        let successor;
        try {
          successor = await slot.withReadyVolume(op.volume_id, () => provider.read(op.volume_id));
        } catch {
          return hold('successor_readback_unavailable', 'refused', unavailable('successor', op.volume_id, op.tab_id));
        }
        if (!successor) return hold('active_destination_not_ready', 'refused', unavailable('successor', op.volume_id, op.tab_id));
        const known = observe(successor, op.tab_id, marker, end, entry, 'successor', op.volume_id);
        if (known.kind === 'present') {
          await slot.update('resolved', 'verified_on_successor', record.attempts, undefined,
            { volumeId: op.volume_id, tabId: op.tab_id }, known);
          return { state: 'reconciled' };
        }
        if (conflict(known)) return hold('successor_marker_conflict_' + known.kind, 'refused', known);
        return hold(known.kind === 'unavailable' ? 'successor_readback_unavailable' : 'successor_verified_absent', 'refused', known);
      }
      // Keep definitive refusals eligible for read-only successor reconciliation.
      if (record.state === 'refused' && record.reason) return hold(record.reason, 'refused', observation);
      return hold(record.reason && record.reason !== 'append_pending' ? record.reason : 'acknowledgment_unknown', 'uncertain', observation);
    }

    if (!created) {
      const retryable = (!record.first_failure || retryableReasons.has(record.first_failure))
        && (!record.reason || retryableReasons.has(record.reason));
      const plan = planApprovalInterruption({
        operationId: request.operationId,
        authority: 'authorized',
        platformConfirmation: 'not_required',
        providerReadback: 'not_applied',
        retryIsIdempotent: retryable,
        retryBudgetRemaining: record.attempts < 2,
        independentWorkAvailable: false,
      });
      if (request.mode !== 'retry' || !plan.affectedActionAllowed) {
        const reason = record.reason ?? record.first_failure ?? 'acknowledgment_unknown';
        if (record.state === 'pending') return hold(reason === 'append_pending' ? 'acknowledgment_unknown' : reason, 'uncertain', observation);
        return hold(reason, record.state, observation);
      }
    }

    const attempts = record.attempts + 1;
    const recovering = !created;
    if (recovering && !record.first_failure && record.attempts) {
      await slot.update('uncertain', 'acknowledgment_unknown', record.attempts);
    }
    await slot.update('pending', 'append_pending', attempts, undefined, undefined, observation);
    let result: ProviderWrite;
    try {
      result = await slot.withReadyVolume(op.volume_id, () => provider.append({
        volumeId: op.volume_id, tabId: op.tab_id, revision: snapshot.revision, entry,
      })) ?? { state: 'refused', reason: 'active_destination_not_ready' };
    } catch {
      result = { state: 'uncertain', reason: 'acknowledgment_unknown' };
    }
    if (result.state !== 'accepted') {
      const reason = attempts >= 2 ? 'retry_exhausted_' + result.reason : result.reason;
      await slot.update(result.state, reason, attempts, result.status);
      return { state: result.state, reason };
    }
    if (!recovering) {
      await slot.clear();
      return { state: 'saved' };
    }

    let readback = unavailable('recovery', op.volume_id, op.tab_id);
    try {
      readback = observe(await provider.read(op.volume_id), op.tab_id, marker, end, entry, 'recovery', op.volume_id);
    } catch {
      // An accepted recovery write still needs independent readback to close the incident.
    }
    if (readback.kind === 'present') {
      await slot.update('resolved', 'verified_present', attempts, undefined, undefined, readback);
      return { state: 'reconciled' };
    }
    if (conflict(readback)) return hold('marker_conflict_' + readback.kind, 'refused', readback, attempts);
    const reason = (attempts >= 2 ? 'retry_exhausted_' : 'recovery_')
      + (readback.kind === 'absent' ? 'absent' : 'readback_unavailable');
    return hold(reason, 'uncertain', readback, attempts);
  });
}
