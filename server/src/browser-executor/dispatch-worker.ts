import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { QueryFunction } from '../db.js';
import { createFoundryBrowserLeaseVerifier } from './lease.js';
import {
  executeGovernedChatgptConversationReturn,
  type Mp006ConversationReturnResult,
} from './chatgpt-handoff-runtime.js';
import {
  formatChatgptRecoveryHandoff, normalizeChatgptConversationUrl,
  type ChatgptHandoffDriver, type ChatgptHandoffObservation,
} from './chatgpt-handoff.js';
import {
  buildSelfHostedHandoffJob,
  parseActiveConversationBinding,
  parseAuthorizedDispatchEvent,
} from './self-hosted-dispatch.js';

export const dispatchInput = z.strictObject({
  workKey: z.string().trim().min(1).max(128),
  eventId: z.string().uuid(),
  workerId: z.string().trim().min(1).max(128),
});

type Transaction = <T>(run: (query: QueryFunction) => Promise<T>) => Promise<T>;
type TimelineRow = { project_key: string; dispatch: unknown };
type LeaseRow = { task_id: string; lease_token: string; fencing_epoch: string };
type ReceiptRow = { event_id: string; return_reason?: string };
const policy = { maxTimeoutMs: 60_000, maxMessageChars: 8_000 };
const scope = 'cbe_chatgpt_return';
const observerApprovalScope = 'cbe_observed_chatgpt_wake';
const ambiguousReturnReasons = new Set(['handoff_submission_unverified', 'handoff_readback_unverified']);

export async function runCbeDispatch(
  rawInput: z.input<typeof dispatchInput>,
  dependencies: {
    query: QueryFunction;
    transaction: Transaction;
    driverFactory: (beforeSubmit: () => Promise<void>) => ChatgptHandoffDriver;
  }
): Promise<{ status: string; reason?: string; receiptId?: string }> {
  const { eventId, workKey, workerId } = dispatchInput.parse(rawInput);
  const { query, transaction, driverFactory } = dependencies;
  const event = (await query<TimelineRow>(
    `SELECT project_key, jsonb_build_object('event_id', event_id, 'work_key', work_key,
      'summary', action_summary, 'result_summary', result_summary,
      'next_action', next_action, 'details', details) AS dispatch
    FROM comind_pm.v_runbook_timeline
    WHERE event_id=$1::uuid AND work_key=$2 AND event_type='recovery'`, [eventId, workKey]
  )).rows[0];
  if (!event?.project_key) return { status: 'BLOCKED', reason: 'dispatch_event_missing' };
  const dispatch = parseAuthorizedDispatchEvent(event.dispatch, workKey, eventId);
  if (!z.string().uuid().safeParse(dispatch.authorityRef).success || dispatch.timeoutMs > policy.maxTimeoutMs) {
    return { status: 'BLOCKED', reason: 'invalid_dispatch_limits_or_authority' };
  }

  const readReceipt = async (read: QueryFunction) => (await read<ReceiptRow>(
    `SELECT event_id, details->>'returnReason' AS return_reason FROM comind_pm.v_runbook_timeline
     WHERE work_key=$1 AND project_key=$2 AND event_type='verification' AND source_ref=$3
       AND details->>'triggerEventId'=$4
     ORDER BY (outcome='pass') DESC NULLS LAST, occurred_at DESC, event_id DESC LIMIT 1`,
    [workKey, event.project_key, `cbe-dispatch:${eventId}`, eventId]
  )).rows[0];
  const isAmbiguous = (receipt: ReceiptRow) =>
    receipt.return_reason !== undefined && ambiguousReturnReasons.has(receipt.return_reason);
  const prior = await readReceipt(query);
  if (prior && !isAmbiguous(prior)) return { status: 'ALREADY_RECORDED', receiptId: prior.event_id };

  const rawBinding = (await query<{ binding: Record<string, unknown> }>(
    'SELECT comind_pm.resolve_lane_conversation_binding($1) AS binding', [workKey]
  )).rows[0]?.binding;
  const bindingId = z.string().uuid().safeParse(rawBinding?.bindingEventId);
  if (!bindingId.success || rawBinding?.status !== 'active' || rawBinding.executionSurface !== 'chatgpt') {
    return { status: 'BLOCKED', reason: 'active_chatgpt_binding_missing' };
  }
  const binding = parseActiveConversationBinding(rawBinding);
  const message = formatChatgptRecoveryHandoff(dispatch.handoff);
  const messageSha256 = createHash('sha256').update(message).digest('hex');

  const verifyAuthority = async (minimumSeconds: number, read = query) => {
    const current = (await read<{ allowed: boolean }>(
      `WITH latest AS (
        SELECT authorization_id, event_id, authorization_type, decision, expires_at, conditions
        FROM comind_pm.v_runbook_authority WHERE project_key=$1 AND work_key=$2
        AND scope=$3 AND effective_at<=clock_timestamp()
        AND (event_id=$4::uuid OR authorization_type='revocation'
          OR decision IN ('denied','revoked'))
        ORDER BY effective_at DESC, created_at DESC, authorization_id DESC LIMIT 1
      )
      SELECT EXISTS (
        SELECT 1 FROM latest WHERE authorization_id=$5::uuid AND event_id=$4::uuid
        AND authorization_type='clearance' AND decision='approved'
        AND expires_at>clock_timestamp()+make_interval(secs=>$6::integer)
        AND conditions->>'bindingEventId'=$7
        AND comind_pm.resolve_lane_conversation_binding($2)->>'bindingEventId'=$7
      ) AS allowed`, [event.project_key, workKey, scope, eventId, dispatch.authorityRef,
      minimumSeconds, bindingId.data]
    )).rows[0];
    return current?.allowed === true;
  };

  const verifyObserverApproval = async (minimumSeconds: number, read = query) => {
    const current = (await read<{ allowed: boolean }>(
      `WITH latest AS (
        SELECT authorization_type, decision, authorized_by, authorized_by_type, effective_at,
               expires_at, source_ref, conditions
        FROM comind_pm.v_runbook_authority
        WHERE project_key=$1 AND work_key=$2 AND scope=$3
          AND (event_id=$4::uuid OR (event_id IS NULL AND decision IN ('denied','revoked')))
        ORDER BY created_at DESC, authorization_id DESC LIMIT 1
      )
      SELECT EXISTS (
        SELECT 1 FROM latest WHERE authorization_type='approval' AND decision='approved'
          AND authorized_by_type='human' AND authorized_by='joseph.hogarth'
          AND effective_at<=clock_timestamp() AND expires_at>clock_timestamp()+make_interval(secs=>$5::integer)
          AND NULLIF(btrim(source_ref), '') IS NOT NULL
          AND conditions->>'bindingEventId'=$6 AND conditions->>'externalConversationId'=$7
          AND conditions->>'messageSha256'=$8 AND conditions->>'clearanceId'=$9
          AND conditions->>'stallEvidenceId'=$10::text
          AND comind_pm.resolve_lane_conversation_binding($2)->>'bindingEventId'=$6
          AND EXISTS (
            SELECT 1 FROM comind_pm.v_runbook_timeline s
            WHERE s.event_id=$10::uuid AND s.project_key=$1 AND s.work_key=$2
              AND s.event_type='verification' AND s.outcome='pass'
              AND s.occurred_at BETWEEN clock_timestamp()-interval '15 minutes' AND clock_timestamp()
              AND s.details #>> '{aedStallEvidence,kind}'='correlation'
              AND s.details #>> '{aedStallEvidence,data,state}'='ready_for_observer_review'
              AND s.details #>> '{aedStallEvidence,data,bindingEventId}'=$6
              AND s.details #>> '{aedStallEvidence,data,conversationId}'=$7
              AND EXISTS (
                SELECT 1 FROM comind_pm.v_runbook_timeline r
                WHERE r.event_id::text=s.details #>> '{aedStallEvidence,data,originRequestEventId}'
                  AND r.project_key=$1 AND r.work_key=$2 AND r.occurred_at<=s.occurred_at
                  AND r.event_type='human_update' AND r.source_system='chatgpt' AND r.actor_type='human'
                  AND NULLIF(btrim(r.actor),'') IS NOT NULL AND NULLIF(btrim(r.source_ref),'') IS NOT NULL
                  AND r.details #>> '{aedStallEvidence,kind}'='origin_request'
                  AND r.details #>> '{aedStallEvidence,data,workKey}'=$2
                  AND r.details #>> '{aedStallEvidence,data,bindingEventId}'=$6
                  AND r.details #>> '{aedStallEvidence,data,conversationId}'=$7
                  AND NULLIF(btrim(r.details #>> '{aedStallEvidence,data,userMessageId}'),'')=
                      s.details #>> '{aedStallEvidence,data,userMessageId}'
              )
              AND NOT EXISTS (
                SELECT 1 FROM comind_pm.v_runbook_timeline newer
                WHERE newer.project_key=$1 AND newer.work_key=$2 AND newer.occurred_at>s.occurred_at
                  AND (newer.details #>> '{aedStallEvidence,kind}' IN ('verified_progress','expected_progress','origin_request')
                    OR (newer.details #>> '{aedStallEvidence,kind}'='visible_thread_readback'
                      AND newer.details #>> '{aedStallEvidence,data,conversationId}'=$7))
              )
          )
      ) AS allowed`, [event.project_key, workKey, observerApprovalScope, eventId,
      minimumSeconds, bindingId.data, binding.externalConversationId, messageSha256, dispatch.authorityRef, dispatch.stallEvidenceId]
    )).rows[0];
    return current?.allowed === true;
  };

  const leaseSeconds = Math.ceil(dispatch.timeoutMs / 1000) + 120;
  if (!await verifyAuthority(leaseSeconds)) return { status: 'BLOCKED', reason: 'clearance_not_current' };
  if (!dispatch.stallEvidenceId) return { status: 'BLOCKED', reason: 'stall_correlation_required' };
  if (!await verifyObserverApproval(leaseSeconds)) return { status: 'BLOCKED', reason: 'observer_approval_not_current' };

  const unavailable = { status: 'BLOCKED', reason: 'exact_task_unavailable_or_requires_reconciliation' };
  const expiredAttempt = async (read: QueryFunction, lock = false) => (await read<{ task_id: string }>(
    `SELECT l.task_id FROM comind.cm_foundry_work_lease l
     JOIN comind.cm_task t ON t.task_id=l.task_id
     WHERE l.task_id=$1::uuid AND t.status='blocked' AND t.title=$2
       AND l.max_attempts=1 AND l.attempt_count=1
       AND (l.state='exhausted' OR (l.state='leased' AND l.lease_expires_at<=clock_timestamp()))
     ${lock ? 'FOR UPDATE OF l' : ''}`, [eventId, `CBE return: ${eventId}`]
  )).rows[0]?.task_id === eventId;

  const reconcileExpiredAttempt = async () => {
    if (!await expiredAttempt(query)) return unavailable;
    const driver = driverFactory(async () => { throw new Error('CBE_RECONCILIATION_CANNOT_SUBMIT'); });
    let observed: ChatgptHandoffObservation | undefined;
    try {
      observed = await driver.reconcile?.({
        targetUrl: binding.registeredConversationUrl, message,
        recoveryId: dispatch.handoff.recoveryId, timeoutMs: dispatch.timeoutMs,
      });
    } catch {
      return unavailable;
    } finally {
      await driver.close().catch(() => undefined);
    }
    if (!observed || observed.posted || !observed.alreadyPresent || !observed.responseStarted ||
        !observed.persistentReadbackObserved ||
        normalizeChatgptConversationUrl(observed.finalUrl) !==
          normalizeChatgptConversationUrl(binding.registeredConversationUrl)) return unavailable;

    return transaction(async tx => {
      if (!await expiredAttempt(tx, true)) return unavailable;
      const existing = await readReceipt(tx);
      if (existing && !isAmbiguous(existing)) {
        return { status: 'ALREADY_RECORDED', receiptId: existing.event_id };
      }
      if (!await verifyAuthority(1, tx) || !await verifyObserverApproval(1, tx)) return unavailable;
      const receipt = (await tx<{ receipt_id: string }>(
        `SELECT comind_pm.record_runbook_event(
           p_project_key=>$1, p_event_type=>'verification', p_actor=>$2,
           p_summary=>'CBE exact conversation return reconciled after interruption', p_work_key=>$3,
           p_outcome=>'pass', p_source_system=>'supabase', p_source_ref=$4,
           p_result_summary=>'Read-only observation confirmed the existing exact handoff and its response.',
           p_details=>$5::jsonb
         ) AS receipt_id`, [event.project_key, workerId, workKey, `cbe-dispatch:${eventId}`,
          JSON.stringify({ triggerEventId: eventId, bindingEventId: bindingId.data,
            stallEvidenceId: dispatch.stallEvidenceId, messageSha256, returnStatus: 'RETURNED',
            returnReason: 'reconciled_existing_delivery',
            conversationReturned: true, readbackOnly: true, ownershipReleased: true,
            retryEligible: false, controllerMayContinueImplementation: false })]
      )).rows[0]?.receipt_id;
      if (!receipt) throw new Error('CBE_DISPATCH_RECEIPT_UNVERIFIED');
      return { status: 'RETURNED', reason: 'reconciled_existing_delivery', receiptId: receipt };
    });
  };

  // Only the existing, event-addressed one-attempt task is eligible. A crashed
  // worker can leave an ambiguous send, so another process must reconcile it.
  const lease = prior ? undefined : await transaction(async tx => {
    const eligible = (await tx<{ task_id: string }>(
      `SELECT l.task_id FROM comind.cm_foundry_work_lease l
       JOIN comind.cm_task t ON t.task_id=l.task_id
       WHERE l.task_id=$1::uuid AND t.status='blocked' AND t.title=$2
         AND l.max_attempts=1 AND l.attempt_count=0 AND l.state='ready'
       FOR UPDATE OF l`, [eventId, `CBE return: ${eventId}`]
    )).rows[0];
    if (!eligible) return undefined;
    return (await tx<LeaseRow>(
      'SELECT task_id, lease_token, fencing_epoch FROM comind.cm_cbe_claim_return_work($1::uuid,$2,$3)',
      [eventId, workerId, leaseSeconds]
    )).rows[0];
  });
  if (!lease) return reconcileExpiredAttempt();
  if (lease.task_id !== eventId) throw new Error('CBE_LEASE_TASK_MISMATCH');

  const job = buildSelfHostedHandoffJob({
    jobId: eventId, workerInstanceId: workerId, dispatch, binding,
    lease: { taskId: lease.task_id, leaseToken: lease.lease_token, fencingEpoch: Number(lease.fencing_epoch) },
  });
  let result: Mp006ConversationReturnResult;
  const verifyLease = createFoundryBrowserLeaseVerifier(query);
  const clearanceCurrent = await verifyAuthority(leaseSeconds - 5);
  const observerApprovalCurrent = clearanceCurrent && await verifyObserverApproval(leaseSeconds - 5);
  if (observerApprovalCurrent) {
    result = await executeGovernedChatgptConversationReturn(job, policy, {
      leaseVerifier: verifyLease,
      driverFactory: () => driverFactory(async () => {
        const currentLease = await verifyLease(job.lease, new Date().toISOString());
        if (!currentLease.valid || !await verifyAuthority(30) || !await verifyObserverApproval(30)) {
          throw new Error('CBE_PRE_SUBMIT_ADMISSION_FAILED');
        }
      }),
    });
  } else {
    result = {
      returnStatus: 'RETURN_UNAVAILABLE', conversationReturned: false, conversationReturnImpossible: true,
      returnReason: clearanceCurrent ? 'observer_approval_not_current' : 'clearance_not_current',
      returnWhy: clearanceCurrent ? 'Observer approval changed before execution.' : 'CLEAR or the origin binding changed before execution.',
      ownershipReleased: true, controllerMayContinueImplementation: false, retryEligible: false, evidence: {},
    };
  }

  // Finalize and record together. A rollback leaves the one-attempt task
  // unavailable for automatic replay and requires destination reconciliation.
  const receiptId = await transaction(async tx => {
    const finished = (await tx<{ finished: boolean }>(
      'SELECT comind.cm_foundry_finish_work($1::uuid,$2,$3::uuid,$4::bigint,$5) AS finished',
      [eventId, workerId, job.lease.leaseToken, job.lease.fencingEpoch, result.conversationReturned]
    )).rows[0]?.finished;
    if (!finished) throw new Error('CBE_DISPATCH_FINALIZATION_UNVERIFIED');
    const receipt = (await tx<{ receipt_id: string }>(
      `SELECT comind_pm.record_runbook_event(
         p_project_key=>$1, p_event_type=>'verification', p_actor=>$2,
         p_summary=>'CBE exact conversation return attempt finalized', p_work_key=>$3,
         p_outcome=>$4, p_source_system=>'supabase', p_source_ref=>$5,
         p_result_summary=>$6, p_details=>$7::jsonb
       ) AS receipt_id`, [event.project_key, workerId, workKey, result.conversationReturned ? 'pass' : 'blocked',
        `cbe-dispatch:${eventId}`, result.returnWhy,
        JSON.stringify({ ...result, retryEligible: false, triggerEventId: eventId, bindingEventId: bindingId.data,
          stallEvidenceId: dispatch.stallEvidenceId })]
    )).rows[0]?.receipt_id;
    if (!receipt) throw new Error('CBE_DISPATCH_RECEIPT_UNVERIFIED');
    return receipt;
  });
  return { status: result.returnStatus, reason: result.returnReason, receiptId };
}
