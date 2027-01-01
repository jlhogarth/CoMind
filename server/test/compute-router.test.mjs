import test from 'node:test';
import assert from 'node:assert/strict';
import { routeCompute } from '../dist/compute-router.js';

const baseRoutes = () => ({
  LOCAL: { available: true, sufficient: true, qualityScore: 80, maxSensitivity: 'restricted', estimatedCostUsd: 0, costEvidence: 'not_required' },
  API_BATCH: { available: true, sufficient: true, qualityScore: 90, maxSensitivity: 'confidential', estimatedCostUsd: 0.05, costEvidence: 'fresh', creditBenefit: covered(1) },
  API_REALTIME: { available: true, sufficient: true, qualityScore: 95, maxSensitivity: 'confidential', estimatedCostUsd: 0.1, costEvidence: 'fresh', creditBenefit: covered(1) },
  CHAT_WORK: { available: true, sufficient: true, qualityScore: 98, maxSensitivity: 'confidential', estimatedCostUsd: 0.2, costEvidence: 'fresh' },
});

function covered(remainingUsd) {
  return { state: 'verified_available', sourceReference: 'private-grant-readback', observedAt: '2026-11-22T09:00:00Z',
    expiresAt: '2026-11-23T09:00:00Z', remainingUsd, scopeVerified: true, paidFallbackBlocked: true };
}

function request(overrides = {}) {
  return {
    taskClass: 'test',
    requiresBrowser: false,
    browserMeter: 'unmetered',
    requiresAuthenticatedUi: false,
    requiresHumanInteraction: false,
    deferredAllowed: false,
    maxLatencySeconds: 60,
    bulkWork: false,
    requiredQualityScore: 70,
    riskTier: 'low',
    dataSensitivity: 'internal',
    userImportance: 50,
    humanApprovalRequired: false,
    humanApprovalGranted: false,
    additionalCashApproved: false,
    decisionAt: '2026-11-22T09:01:00Z',
    routes: baseRoutes(),
    ...overrides,
  };
}

test('selects LOCAL when local capability is sufficient', () => {
  const decision = routeCompute(request());
  assert.equal(decision.status, 'ROUTED');
  assert.equal(decision.selectedRoute, 'LOCAL');
});

test('selects API_BATCH for deferred bulk work when local quality is insufficient', () => {
  const routes = baseRoutes();
  routes.LOCAL.qualityScore = 60;
  const decision = routeCompute(request({ deferredAllowed: true, bulkWork: true, maxLatencySeconds: 86400, requiredQualityScore: 85, routes }));
  assert.equal(decision.selectedRoute, 'API_BATCH');
});

test('selects API_REALTIME for synchronous hosted reasoning', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  const decision = routeCompute(request({ requiredQualityScore: 90, routes }));
  assert.equal(decision.selectedRoute, 'API_REALTIME');
});

const capacity = (remainingPct = 86) => ({
  current: { accountRef: 'synthetic', sourceRef: 'test-settings', windowRef: 'sample',
    remainingPct, observedAt: '2026-11-22T09:00:00Z', refreshAt: '2026-11-26T09:00:00Z' },
  savedResets: 0, earliestExpiry: null, assistantResetEnabled: false, awaitingResetReadback: false,
});
const workPlan = { workload: 'engineering', surface: 'codex', standardMaxPoints: 1,
  reservedPoints: 0, paidFallbackBlocked: true };

test('selects CHAT_WORK for interactive UI with verified shared headroom', () => {
  const decision = routeCompute(request({ requiresBrowser: true, requiresAuthenticatedUi: true, capacity: capacity(), workPlan }));
  assert.equal(decision.selectedRoute, 'CHAT_WORK');
});

test('fails closed when browser interaction is required but CHAT_WORK is unavailable', () => {
  const routes = baseRoutes();
  routes.CHAT_WORK.available = false;
  const decision = routeCompute(request({ requiresBrowser: true, routes }));
  assert.equal(decision.status, 'BLOCKED');
  assert.equal(decision.escalationReason, 'NO_GOVERNED_ROUTE_AVAILABLE');
});

test('rejects stale cost evidence for metered routes', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  routes.API_BATCH.costEvidence = 'stale';
  const decision = routeCompute(request({ deferredAllowed: true, bulkWork: true, maxLatencySeconds: 86400, requiredQualityScore: 85, routes }));
  assert.equal(decision.selectedRoute, 'API_REALTIME');
  assert.ok(decision.rejectedRoutes.find((x) => x.route === 'API_BATCH')?.reasons.includes('fresh_cost_evidence_required'));
});

test('fails closed when sensitivity exceeds every eligible route', () => {
  const routes = baseRoutes();
  routes.LOCAL.available = false;
  const decision = routeCompute(request({ dataSensitivity: 'restricted', requiredQualityScore: 90, routes }));
  assert.equal(decision.status, 'BLOCKED');
});

test('critical work blocks before routing without human approval', () => {
  const decision = routeCompute(request({ riskTier: 'critical' }));
  assert.equal(decision.status, 'BLOCKED');
  assert.equal(decision.escalationReason, 'HUMAN_APPROVAL_REQUIRED');
});

test('batch is rejected when latency budget is below the governed completion window', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  const decision = routeCompute(request({ deferredAllowed: true, bulkWork: true, maxLatencySeconds: 3600, requiredQualityScore: 85, routes }));
  assert.equal(decision.selectedRoute, 'API_REALTIME');
  assert.ok(decision.rejectedRoutes.find((x) => x.route === 'API_BATCH')?.reasons.includes('latency_too_low_for_batch_window'));
});

test('throws on invalid importance instead of silently normalizing it', () => {
  assert.throws(() => routeCompute(request({ userImportance: 101 })), /invalid_userImportance/);
});

test('unknown benefit balance blocks API, without inventing a zero-cost route', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  delete routes.API_REALTIME.creditBenefit;
  const d = routeCompute(request({ requiredQualityScore: 90, routes }));
  assert.equal(d.status, 'BLOCKED');
  assert.ok(d.rejectedRoutes.find(x => x.route === 'API_REALTIME').reasons.includes('verified_credit_evidence_required'));
});

test('available grant without a paid-fallback stop blocks dispatch recommendation', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  routes.API_REALTIME.creditBenefit.paidFallbackBlocked = false;
  const d = routeCompute(request({ requiredQualityScore: 90, routes }));
  assert.equal(d.status, 'BLOCKED');
  assert.ok(d.rejectedRoutes.find(x => x.route === 'API_REALTIME').reasons.includes('paid_fallback_not_blocked'));
});

test('partial or expired grant blocks before purchased-credit spillover', () => {
  for (const mutation of [b => { b.remainingUsd = 0.01; }, b => { b.expiresAt = '2026-11-22T09:00:00Z'; }]) {
    const routes = baseRoutes();
    routes.LOCAL.sufficient = false;
    mutation(routes.API_REALTIME.creditBenefit);
    const d = routeCompute(request({ requiredQualityScore: 90, routes }));
    assert.equal(d.status, 'BLOCKED');
    assert.ok(d.rejectedRoutes.find(x => x.route === 'API_REALTIME').reasons.includes('benefit_insufficient_or_expired'));
  }
});

test('stale or wrong-scope evidence cannot authorize benefit usage', () => {
  for (const mutation of [b => { b.observedAt = '2026-11-21T09:00:00Z'; }, b => { b.scopeVerified = false; }]) {
    const routes = baseRoutes();
    routes.LOCAL.sufficient = false;
    mutation(routes.API_REALTIME.creditBenefit);
    const d = routeCompute(request({ requiredQualityScore: 90, routes }));
    assert.equal(d.status, 'BLOCKED');
  }
});

test('documented inapplicability requires separate cash authority', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  routes.API_REALTIME.creditBenefit = { ...covered(null), state: 'not_applicable', remainingUsd: null };
  assert.equal(routeCompute(request({ requiredQualityScore: 90, routes })).status, 'BLOCKED');
  const approved = routeCompute(request({ requiredQualityScore: 90, routes, additionalCashApproved: true }));
  assert.equal(approved.selectedRoute, 'API_REALTIME');
});

test('covered credit is selected before an authorized cash route if both qualify', () => {
  const routes = baseRoutes();
  routes.LOCAL.sufficient = false;
  routes.API_BATCH.creditBenefit = { ...covered(null), state: 'not_applicable', remainingUsd: null };
  const d = routeCompute(request({ requiredQualityScore: 85, deferredAllowed: true, bulkWork: true,
    maxLatencySeconds: 86400, additionalCashApproved: true, routes }));
  assert.equal(d.selectedRoute, 'API_REALTIME');
});

import { capacityStatus, band } from '../dist/shared-capacity.js';

function interactive(data, plan = workPlan) {
  return routeCompute(request({requiresBrowser:true, capacity:data, workPlan:plan}));
}
test('weekly bands include exact lower boundaries and protect the reserve after reservations', () => {
  assert.deepEqual([100,60,59.9,30,29,15,14,5,4,0,-1].map(band),
    ['normal','normal','prioritize','prioritize','engineering','engineering','essential','essential','continuity','continuity','unknown']);
  for (const [workload, floor] of Object.entries({discretionary:60,administration:30,engineering:15,acceptance:5,recovery:5,continuity:0})) {
    const plan = {...workPlan, workload, reservedPoints:2};
    assert.equal(interactive(capacity(floor+3),plan).status,'ROUTED');
    assert.equal(interactive(capacity(floor+2.9),plan).status,'BLOCKED');
  }
});
test('all shared surfaces require fresh sourced capacity, a bound and blocked spillover', () => {
  for (const surface of ['codex','reasoning','image','voice']) {
    const plan = {...workPlan,surface};
    assert.equal(interactive(undefined,plan).status,'BLOCKED');
    assert.equal(interactive(capacity(), {...plan,paidFallbackBlocked:false}).status,'BLOCKED');
    assert.equal(interactive(capacity(), {...plan,standardMaxPoints:0}).status,'BLOCKED');
    assert.equal(interactive(capacity(),plan).status,'ROUTED');
  }
  for (const mutation of [{sourceRef:''},{remainingPct:NaN},{remainingPct:101},{observedAt:'2026-11-21T09:00:00Z'},
    {observedAt:'2026-11-22T09:02:00Z'},{refreshAt:'2026-11-22T09:01:00Z'}]) {
    const data=capacity(); Object.assign(data.current,mutation);
    assert.equal(interactive(data).status,'BLOCKED');
  }
  assert.equal(interactive({...capacity(),awaitingResetReadback:true}).status,'BLOCKED');
});
test('Instant requires text-only enforcement and cannot operate UI, local still wins', () => {
  const plan={...workPlan,workload:'administration',surface:'instant_text',instantOnly:true,standardMaxPoints:0};
  assert.equal(interactive(capacity(),plan).status,'BLOCKED');
  const r=request({workPlan:plan});
  assert.equal(routeCompute(r).selectedRoute,'LOCAL');
  r.routes.LOCAL.sufficient=false;
  assert.equal(routeCompute(r).selectedRoute,'CHAT_WORK');
  r.workPlan={...plan,instantOnly:false};
  assert.notEqual(routeCompute(r).selectedRoute,'CHAT_WORK');
});
test('acceleration requires explicit authority and time benefit, charges multiplier against headroom', () => {
  const acceleration={includedMultiplier:8,creditMultiplier:6,standardSeconds:60,acceleratedSeconds:15,
    approved:true,justification:'time-critical recovery',rateSource:'tested rate'};
  for (const delta of [{approved:false},{rateSource:''},{justification:''},{acceleratedSeconds:61},{includedMultiplier:NaN}]) {
    assert.equal(interactive(capacity(),{...workPlan,acceleration:{...acceleration,...delta}}).status,'BLOCKED');
  }
  assert.equal(interactive(capacity(37),{...workPlan,acceleration}).status,'BLOCKED');
  assert.equal(interactive(capacity(38),{...workPlan,acceleration}).status,'ROUTED');
});
test('reset eligibility distinguishes manual, expiry exception and assistant settings', () => {
  const view=(n,expiry='2026-11-25T09:01:00Z',enabled=true)=>capacityStatus({...capacity(n),savedResets:1,
    earliestExpiry:expiry,assistantResetEnabled:enabled},request().decisionAt);
  assert.equal(view(80).manualReset,false);
  assert.equal(view(79).manualReset,true);
  assert.equal(view(99,'2026-11-24T09:01:00Z').manualReset,true);
  assert.equal(view(100,'2026-11-24T09:01:00Z').manualReset,false);
  assert.equal(view(10).assistantReset,true);
  assert.equal(view(10,undefined,false).assistantReset,false);
  assert.equal(view(11).assistantReset,false);
  assert.equal(view(5,'2026-11-22T09:01:00Z').manualReset,false);
});
test('forecast rejects changed windows, identity, increases, short intervals and protects priority work', () => {
  const data=capacity(70);
  data.previous={...data.current,remainingPct:80,observedAt:'2026-11-21T21:00:00Z'};
  const status=capacityStatus(data,request().decisionAt);
  assert.equal(status.pointsPerDay,20);
  assert.equal(status.beforeRefresh,true);
  assert.equal(interactive(data,{...workPlan,workload:'administration'}).status,'BLOCKED');
  for (const change of [{accountRef:'other'},{windowRef:'restart'},{remainingPct:50},{observedAt:'2026-11-22T08:59:00Z'}]) {
    assert.equal(capacityStatus({...data,previous:{...data.previous,...change}},request().decisionAt).pointsPerDay,null);
  }
});
test('metered browser needs a verified provider ceiling and recharge block even with approved spend', () => {
  const browserMeter={authorizedUsd:0.5,providerHardCapUsd:0.5,observedAt:'2026-11-22T09:00:00Z',
    evidenceRef:'test-provider-billing-fence',autoRechargeBlocked:true};
  const r=request({requiresBrowser:true,capacity:capacity(),workPlan,browserMeter,additionalCashApproved:true});
  assert.equal(routeCompute(r).selectedRoute,'CHAT_WORK');
  for(const change of [{autoRechargeBlocked:false},{providerHardCapUsd:0.544},{providerHardCapUsd:NaN},
    {evidenceRef:''},{observedAt:'2026-11-20T09:00:00Z'}]) {
    assert.equal(routeCompute({...r,browserMeter:{...browserMeter,...change}}).status,'BLOCKED');
  }
  assert.equal(routeCompute({...r,browserMeter:undefined}).status,'BLOCKED');
  assert.equal(routeCompute({...r,additionalCashApproved:false}).status,'BLOCKED');
});

import {spawnSync} from 'node:child_process';
test('normal preflight binds private observations and cannot infer a funding stop from grant or balance',()=>{
  const run=(input)=>spawnSync(process.execPath,['scripts/compute-preflight.mjs'],{cwd:new URL('../',import.meta.url),input:JSON.stringify(input),encoding:'utf8'});
  const report={observations:[{...capacity(),grantUsd:100,fundingVerified:false}]};
  const r=request({workPlan});
  const ok=run({request:r,report});
  assert.equal(ok.status,0);
  assert.equal(JSON.parse(ok.stdout).decision.selectedRoute,'LOCAL');
  r.routes.LOCAL.sufficient=false;
  const deny=run({request:r,report});
  assert.equal(deny.status,2);
  assert.equal(JSON.parse(deny.stdout).decision.status,'BLOCKED');
  assert.equal(run({}).status,1);
});
