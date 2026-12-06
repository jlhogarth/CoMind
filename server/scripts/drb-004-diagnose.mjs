import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Accept only observations from the provider and the independently read ledger.
// The run creation timestamp belongs to the original run, even after a rerun.
export function diagnoseDueSlot({ dueAt, deadlineAt, observedAt, provider, ledger }) {
  const due = Date.parse(dueAt);
  const deadline = Date.parse(deadlineAt);
  const observed = Date.parse(observedAt);
  if (![due, deadline, observed].every(Number.isFinite) || deadline <= due) {
    throw new Error('Expected a valid due slot, deadline and observation time');
  }
  if (provider?.state === 'verified' && !Array.isArray(provider.runs)) {
    throw new Error('Verified provider evidence requires an array of runs');
  }
  if (ledger?.state === 'verified' && !Array.isArray(ledger.receipts)) {
    throw new Error('Verified ledger evidence requires an array of receipts');
  }
  const result = (stage, nextAction, timing = {}) => ({ stage, nextAction, timing });
  if (provider?.state !== 'verified' || ledger?.state !== 'verified') {
    return result('evidence_unavailable', 'Recover authoritative run and ledger readbacks before any retry.');
  }
  const scheduledRuns = provider.runs.filter(run => run.event === 'schedule' && Date.parse(run.dueAt) === due);
  const receipts = ledger.receipts.filter(receipt => receipt.trigger === 'scheduled' && Date.parse(receipt.dueAt) === due);
  if (scheduledRuns.length > 1 || receipts.length > 1) {
    return result('conflicting_evidence', 'Resolve multiple scheduled run or receipt identities before any retry.');
  }
  const [run] = scheduledRuns;
  const [receipt] = receipts;
  if (!run) {
    if (receipt) return result('unattributed_receipt', 'Locate the scheduled provider run for the existing receipt.');
    if (observed < deadline) return result('waiting', 'Check the same slot at its deadline.');
    return result('no_scheduled_run_visible', 'Recheck the same slot after the deadline and preserve the missed observation.');
  }
  const created = Date.parse(run.createdAt);
  const runnerStarted = Date.parse(run.originalRunnerStartedAt);
  const checked = Date.parse(receipt?.observedAt);
  if (!Number.isFinite(created) || created < due || created > observed
      || (run.originalRunnerStartedAt != null
        && (!Number.isFinite(runnerStarted) || runnerStarted < created || runnerStarted > observed))
      || (receipt && (!Number.isFinite(checked) || checked < created || checked > observed
        || (Number.isFinite(runnerStarted) && checked < runnerStarted)))) {
    return result('inconsistent_timestamps', 'Reconcile original-attempt timestamps against provider and ledger evidence.');
  }
  const timing = { runCreatedAfterDueMs: created - due };
  if (Number.isFinite(runnerStarted)) timing.runnerStartedAfterRunCreatedMs = runnerStarted - created;
  if (receipt) timing.receiptAfterDeadlineMs = checked - deadline;

  // Keep receipt outcome separate from where the deadline was crossed.
  const outcome = !receipt ? 'no_receipt'
    : !['below_review', 'review', 'escalation'].includes(receipt.size) ? 'measurement_failed'
      : checked < deadline ? 'on_time' : 'late';
  const withOutcome = (stage, nextAction) => ({ ...result(stage, nextAction, timing), outcome });
  if (created >= deadline) {
    return withOutcome('deadline_before_run_creation', 'Inspect GitHub schedule delivery and retain the original slot; reconcile any receipt before retry.');
  }
  if (runnerStarted >= deadline) {
    return withOutcome('deadline_before_runner_start', 'Inspect the original job queue and setup history; reconcile any receipt before retry.');
  }
  if (!receipt) {
    if (observed < deadline) return withOutcome('waiting', 'Check the original run and ledger at the slot deadline.');
    return withOutcome('run_without_receipt', 'Inspect the original job conclusion and last completed step, then reconcile the ledger before retry.');
  }
  if (outcome === 'measurement_failed') {
    return withOutcome('measurement_failed', 'Inspect the original Google Viewer and document-read evidence; preserve the existing receipt.');
  }
  if (outcome === 'on_time') return withOutcome('on_time', 'Keep the scheduled receipt and verify protected Console readback.');
  if (!Number.isFinite(runnerStarted)) {
    return withOutcome('runner_timing_unavailable', 'Retrieve the original runner start timestamp, rather than a rerun timestamp.');
  }
  return withOutcome('deadline_after_runner_start', 'Inspect the original setup, Google authentication, measurement and receipt steps.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(diagnoseDueSlot(JSON.parse(readFileSync(0, 'utf8'))), null, 2));
  } catch {
    console.error('Expected DRB-004 slot, provider and ledger evidence as JSON on standard input.');
    process.exitCode = 1;
  }
}
