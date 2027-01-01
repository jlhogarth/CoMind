// Deterministic CR-001 preflight. Private request JSON on stdin. No dispatch or provider credentials.
import { readFileSync } from 'node:fs';
import { routeCompute } from '../dist/compute-router.js';
import { capacityStatus } from '../dist/shared-capacity.js';
try {
  const { request, report } = JSON.parse(readFileSync(0, 'utf8'));
  const [current, previous] = report.observations;
  const capacity = current && { ...current, previous: previous?.current };
  // The private meter is observational. A grant balance cannot attest project scope or authorize fallback.
  if (current?.fundingVerified !== true) {
    delete request.routes.API_BATCH.creditBenefit;
    delete request.routes.API_REALTIME.creditBenefit;
  }
  if (request.workPlan && current?.personalCreditStopVerified !== true) {
    request.workPlan.paidFallbackBlocked = false;
  }
  const decisionAt = new Date().toISOString();
  const decision = routeCompute({ ...request, decisionAt, capacity });
  console.log(JSON.stringify({ decisionAt, status: capacityStatus(capacity, decisionAt), decision }));
  if (decision.status === 'BLOCKED') process.exitCode = 2;
} catch {
  console.error('Invalid private preflight input. No work dispatched.');
  process.exitCode = 1;
}
