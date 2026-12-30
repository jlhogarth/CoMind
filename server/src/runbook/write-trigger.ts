import { createHash } from 'node:crypto';
import { planApprovalInterruption } from '../continuous-excellence/approval-interruption.js';
import type { WriteJournal, WriteOperation } from './write-journal.js';

export interface WriteSnapshot {
  revision: string;
  tabIds: string[];
  tabText: string[];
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

function observe(snapshot: WriteSnapshot, wantedTab: string, marker: string, end: string, entry: string) {
  if (!snapshot.revision || !snapshot.tabIds.includes(wantedTab)) return 'unavailable';
  const starts = snapshot.tabText.reduce((n, tab) => n + tab.split(marker).length - 1, 0);
  const ends = snapshot.tabText.reduce((n, tab) => n + tab.split(end).length - 1, 0);
  if (!starts && !ends) return 'absent';
  const text = snapshot.tabText[snapshot.tabIds.indexOf(wantedTab)];
  return starts === 1 && ends === 1 && text?.includes(entry) ? 'present' : 'conflict';
}

export async function triggerRunBookWrite(
  request: WriteRequest, provider: RunBookWriter, journal: WriteJournal,
): Promise<WriteResult> {
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(request.operationId)
    || !/^[A-Za-z0-9_-]{1,160}$/.test(request.volumeId) || !/^[A-Za-z0-9_.-]{1,160}$/.test(request.tabId)
    || ![request.ownerRef, request.payloadRef].every(ref => ref.trim() && ref.length <= 256 && !/[\x00-\x1f]/.test(ref))) {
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
    const hold = async (reason: string, state: 'refused' | 'uncertain' = 'uncertain') => {
      await slot.update(state, reason, record.attempts);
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
    const readUnavailable = () => {
      if (record.reason && !retryableReasons.has(record.reason)) {
        return { state: record.state as 'refused' | 'uncertain', reason: record.reason };
      }
      return hold('readback_unavailable');
    };

    let snapshot: WriteSnapshot;
    try {
      snapshot = await provider.read(record.volume_id);
    } catch {
      return readUnavailable();
    }
    const observation = observe(snapshot, record.tab_id, marker, end, entry);
    if (observation === 'present') {
      if (created || (!record.attempts && !record.first_failure)) await slot.clear();
      else {
        if (!record.first_failure) await slot.update('uncertain', 'acknowledgment_unknown', record.attempts);
        await slot.update('resolved', 'verified_present', record.attempts);
      }
      return { state: 'reconciled' };
    }
    if (observation === 'conflict') return hold('marker_conflict', 'refused');
    if (observation === 'unavailable') return readUnavailable();

    if (request.mode === 'reconcile') {
      // A confirmed single refusal can be resolved by evidence of an authorized
      // recovery in the successor. An unknown outcome still belongs to its first target.
      if (!originalTarget && record.state === 'refused' && record.attempts === 1
        && record.reason === record.first_failure && ['provider_refusal', 'active_destination_not_ready'].includes(record.reason ?? '')) {
        let successor;
        try {
          successor = await slot.withReadyVolume(op.volume_id, () => provider.read(op.volume_id));
        } catch {
          return { state: 'uncertain', reason: 'successor_readback_unavailable' };
        }
        if (!successor) return { state: 'refused', reason: 'active_destination_not_ready' };
        const known = observe(successor, op.tab_id, marker, end, entry);
        if (known === 'present') {
          await slot.update('resolved', 'verified_on_successor', record.attempts, undefined,
            { volumeId: op.volume_id, tabId: op.tab_id });
          return { state: 'reconciled' };
        }
        if (known === 'conflict') return { state: 'refused', reason: 'successor_marker_conflict' };
      }
      return { state: 'uncertain', reason: 'verified_absent' };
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
        if (record.state === 'pending') return hold(reason === 'append_pending' ? 'acknowledgment_unknown' : reason);
        return { state: record.state, reason };
      }
    }

    const attempts = record.attempts + 1;
    const recovering = !created;
    if (recovering && !record.first_failure && record.attempts) {
      await slot.update('uncertain', 'acknowledgment_unknown', record.attempts);
    }
    await slot.update('pending', 'append_pending', attempts);
    let result: ProviderWrite;
    try {
      result = await slot.withReadyVolume(op.volume_id, () => provider.append({
        volumeId: op.volume_id, tabId: op.tab_id, revision: snapshot.revision, entry,
      })) ?? { state: 'refused', reason: 'active_destination_not_ready' };
    } catch {
      result = { state: 'uncertain', reason: 'acknowledgment_unknown' };
    }
    if (result.state !== 'accepted') {
      await slot.update(result.state, result.reason, attempts, result.status);
      return { state: result.state, reason: result.reason };
    }
    if (!recovering) {
      await slot.clear();
      return { state: 'saved' };
    }

    try {
      const readback = await provider.read(op.volume_id);
      if (observe(readback, op.tab_id, marker, end, entry) === 'present') {
        await slot.update('resolved', 'verified_present', attempts);
        return { state: 'reconciled' };
      }
    } catch {
      // An accepted recovery write still needs independent readback to close the incident.
    }
    await slot.update('uncertain', 'recovery_readback_unconfirmed', attempts);
    return { state: 'uncertain', reason: 'recovery_readback_unconfirmed' };
  });
}
