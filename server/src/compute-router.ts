import { capacityRejections, type Capacity, type WorkPlan } from './shared-capacity.js';
export type ComputeRoute = 'LOCAL' | 'API_BATCH' | 'API_REALTIME' | 'CHAT_WORK';
export type RiskTier = 'low' | 'medium' | 'high' | 'critical';
export type DataSensitivity = 'public' | 'internal' | 'confidential' | 'restricted';
export type CostEvidenceState = 'fresh' | 'stale' | 'unknown' | 'not_required';

// Supplied by the existing FinOps authority, never inferred from an advertised offer.
export interface CreditBenefitEvidence {
  state: 'verified_available' | 'verified_exhausted' | 'not_applicable';
  sourceReference: string;
  observedAt: string;
  expiresAt: string | null;
  remainingUsd: number | null;
  scopeVerified: boolean;
  paidFallbackBlocked: boolean;
}

export interface RouteCapability {
  available: boolean;
  sufficient: boolean;
  qualityScore: number;
  maxSensitivity: DataSensitivity;
  estimatedCostUsd: number | null;
  costEvidence: CostEvidenceState;
  creditBenefit?: CreditBenefitEvidence;
}

export interface ComputeRoutingRequest {
  taskClass: string;
  capacity?: Capacity;
  workPlan?: WorkPlan;
  // A client step limit is not a provider billing stop.
  browserMeter?: 'unmetered' | {
    authorizedUsd: number; providerHardCapUsd: number; evidenceRef: string;
    observedAt: string; autoRechargeBlocked: boolean;
  };
  requiresBrowser: boolean;
  requiresAuthenticatedUi: boolean;
  requiresHumanInteraction: boolean;
  deferredAllowed: boolean;
  maxLatencySeconds: number;
  bulkWork: boolean;
  requiredQualityScore: number;
  riskTier: RiskTier;
  dataSensitivity: DataSensitivity;
  userImportance: number;
  humanApprovalRequired: boolean;
  humanApprovalGranted: boolean;
  // Explicit authority for cash or already-purchased credits after the benefit gate.
  additionalCashApproved: boolean;
  decisionAt: string;
  routes: Record<ComputeRoute, RouteCapability>;
}

export interface RejectedRoute {
  route: ComputeRoute;
  reasons: string[];
}

export interface ComputeRoutingDecision {
  status: 'ROUTED' | 'BLOCKED';
  selectedRoute: ComputeRoute | null;
  rationale: string[];
  rejectedRoutes: RejectedRoute[];
  confidence: 'high' | 'medium' | 'low';
  escalationReason: string | null;
}

const SENSITIVITY_RANK: Record<DataSensitivity, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

const ROUTE_TIE_BREAK: Record<ComputeRoute, number> = {
  LOCAL: 0,
  API_BATCH: 1,
  API_REALTIME: 2,
  CHAT_WORK: 3,
};

function validateRequest(request: ComputeRoutingRequest): void {
  if (!request.taskClass.trim()) throw new Error('taskClass_required');
  if (!Number.isFinite(request.maxLatencySeconds) || request.maxLatencySeconds < 0) {
    throw new Error('invalid_maxLatencySeconds');
  }
  if (!Number.isFinite(request.requiredQualityScore) || request.requiredQualityScore < 0 || request.requiredQualityScore > 100) {
    throw new Error('invalid_requiredQualityScore');
  }
  if (!Number.isFinite(request.userImportance) || request.userImportance < 0 || request.userImportance > 100) {
    throw new Error('invalid_userImportance');
  }
  if (!Number.isFinite(Date.parse(request.decisionAt)) || !/^\d{4}-\d\d-\d\dT/.test(request.decisionAt)) {
    throw new Error('invalid_decisionAt');
  }
  if (!Object.hasOwn(SENSITIVITY_RANK, request.dataSensitivity)
      || !['low', 'medium', 'high', 'critical'].includes(request.riskTier)
      || [request.requiresBrowser, request.requiresAuthenticatedUi, request.requiresHumanInteraction,
          request.humanApprovalGranted, request.humanApprovalRequired, request.additionalCashApproved,
          request.deferredAllowed, request.bulkWork].some(value => typeof value !== 'boolean'))
    throw new Error('invalid_governance_inputs');
  for (const [route, capability] of Object.entries(request.routes)) {
    if (!Object.hasOwn(ROUTE_TIE_BREAK, route) || !Object.hasOwn(SENSITIVITY_RANK, capability.maxSensitivity)
        || typeof capability.available !== 'boolean' || typeof capability.sufficient !== 'boolean')
      throw new Error('invalid_compute_route');
    if (!Number.isFinite(capability.qualityScore) || capability.qualityScore < 0 || capability.qualityScore > 100) {
      throw new Error(`invalid_qualityScore:${route}`);
    }
    if (capability.estimatedCostUsd !== null && (!Number.isFinite(capability.estimatedCostUsd) || capability.estimatedCostUsd < 0)) {
      throw new Error(`invalid_estimatedCostUsd:${route}`);
    }
    if (capability.creditBenefit?.remainingUsd !== null && capability.creditBenefit?.remainingUsd !== undefined &&
        (!Number.isFinite(capability.creditBenefit.remainingUsd) || capability.creditBenefit.remainingUsd < 0)) {
      throw new Error(`invalid_creditBenefit_balance:${route}`);
    }
  }
}

function creditRejectionReasons(capability: RouteCapability, request: ComputeRoutingRequest): string[] {
  const evidence = capability.creditBenefit;
  if (!evidence || !evidence.sourceReference.trim() || evidence.scopeVerified !== true ||
      !Number.isFinite(Date.parse(evidence.observedAt)) ||
      Date.parse(evidence.observedAt) > Date.parse(request.decisionAt) ||
      Date.parse(request.decisionAt) - Date.parse(evidence.observedAt) > 60 * 60 * 1000) {
    return ['verified_credit_evidence_required'];
  }
  if (evidence.state === 'verified_available') {
    if (evidence.remainingUsd === null || capability.estimatedCostUsd === null ||
        evidence.remainingUsd < capability.estimatedCostUsd ||
        !evidence.expiresAt || !Number.isFinite(Date.parse(evidence.expiresAt)) ||
        Date.parse(evidence.expiresAt) <= Date.parse(request.decisionAt)) {
      return ['benefit_insufficient_or_expired'];
    }
    if (evidence.paidFallbackBlocked !== true) return ['paid_fallback_not_blocked'];
    return [];
  }
  if (evidence.state === 'verified_exhausted' || evidence.state === 'not_applicable') {
    return request.additionalCashApproved ? [] : ['additional_cash_approval_required'];
  }
  return ['verified_credit_evidence_required'];
}

function routeRejectionReasons(route: ComputeRoute, capability: RouteCapability, request: ComputeRoutingRequest): string[] {
  const reasons: string[] = [];

  if (!capability.available) reasons.push('route_unavailable');
  if (!capability.sufficient) reasons.push('capability_insufficient');
  if (capability.qualityScore < request.requiredQualityScore) reasons.push('quality_below_requirement');
  if (SENSITIVITY_RANK[request.dataSensitivity] > SENSITIVITY_RANK[capability.maxSensitivity]) {
    reasons.push('data_sensitivity_not_permitted');
  }

  const interactiveUiRequired = request.requiresBrowser || request.requiresAuthenticatedUi || request.requiresHumanInteraction;
  if (interactiveUiRequired && route !== 'CHAT_WORK') reasons.push('interactive_ui_requires_chat_work');

  if (route === 'API_BATCH') {
    if (!request.deferredAllowed) reasons.push('deferred_processing_not_allowed');
    if (!request.bulkWork) reasons.push('not_batch_suitable');
    if (request.maxLatencySeconds < 86_400) reasons.push('latency_too_low_for_batch_window');
  }

  if (route === 'CHAT_WORK') {
    if (!interactiveUiRequired && !request.workPlan) reasons.push('chat_work_not_required');
    if (request.requiresBrowser || request.requiresAuthenticatedUi) {
      const meter = request.browserMeter;
      if (meter !== 'unmetered') {
        const age = meter ? Date.parse(request.decisionAt) - Date.parse(meter.observedAt) : NaN;
        if (!meter || request.additionalCashApproved !== true || meter.autoRechargeBlocked !== true ||
            !meter.evidenceRef?.trim() || !Number.isFinite(age) || age < 0 || age > 3600000 ||
            !Number.isFinite(meter.authorizedUsd) || !Number.isFinite(meter.providerHardCapUsd) ||
            meter.providerHardCapUsd <= 0 || meter.providerHardCapUsd > meter.authorizedUsd)
          reasons.push('enforced_browser_budget_required');
      }
    }
    if (interactiveUiRequired && request.workPlan?.surface === 'instant_text') reasons.push('instant_cannot_operate_ui');
    reasons.push(...capacityRejections(request.capacity, request.workPlan, request.decisionAt));
  }

  if (route !== 'LOCAL') {
    if (capability.costEvidence !== 'fresh') reasons.push('fresh_cost_evidence_required');
    if (capability.estimatedCostUsd === null) reasons.push('normalized_cost_estimate_required');
  }

  if ((route === 'API_BATCH' || route === 'API_REALTIME') && request.workPlan?.acceleration)
    reasons.push('accelerated_chat_not_api_authority');
  if (route === 'API_BATCH' || route === 'API_REALTIME') {
    reasons.push(...creditRejectionReasons(capability, request));
  }

  return reasons;
}

export function routeCompute(request: ComputeRoutingRequest): ComputeRoutingDecision {
  validateRequest(request);

  if ((request.riskTier === 'critical' || request.humanApprovalRequired) && !request.humanApprovalGranted) {
    return {
      status: 'BLOCKED',
      selectedRoute: null,
      rationale: ['Execution requires explicit human approval before substrate selection.'],
      rejectedRoutes: (Object.keys(request.routes) as ComputeRoute[]).map((route) => ({
        route,
        reasons: ['human_approval_required'],
      })),
      confidence: 'high',
      escalationReason: 'HUMAN_APPROVAL_REQUIRED',
    };
  }

  const rejectedRoutes: RejectedRoute[] = [];
  const candidates: Array<{ route: ComputeRoute; capability: RouteCapability }> = [];

  for (const route of Object.keys(request.routes) as ComputeRoute[]) {
    const capability = request.routes[route];
    const reasons = routeRejectionReasons(route, capability, request);
    if (reasons.length > 0) rejectedRoutes.push({ route, reasons });
    else candidates.push({ route, capability });
  }

  if (candidates.length === 0) {
    return {
      status: 'BLOCKED',
      selectedRoute: null,
      rationale: ['No available route satisfies capability, latency, security, authority, and economic-evidence requirements.'],
      rejectedRoutes,
      confidence: 'high',
      escalationReason: 'NO_GOVERNED_ROUTE_AVAILABLE',
    };
  }

  candidates.sort((a, b) => {
    if (a.route === 'LOCAL' || b.route === 'LOCAL') return ROUTE_TIE_BREAK[a.route] - ROUTE_TIE_BREAK[b.route];
    const aCost = (a.route === 'CHAT_WORK' || a.capability.creditBenefit?.state === 'verified_available') ? 0 : (a.capability.estimatedCostUsd ?? 0);
    const bCost = (b.route === 'CHAT_WORK' || b.capability.creditBenefit?.state === 'verified_available') ? 0 : (b.capability.estimatedCostUsd ?? 0);
    if (request.workPlan?.surface === 'instant_text' && (a.route === 'CHAT_WORK' || b.route === 'CHAT_WORK'))
      return a.route === 'CHAT_WORK' ? -1 : 1;
    if (aCost !== bCost) return aCost - bCost;
    return ROUTE_TIE_BREAK[a.route] - ROUTE_TIE_BREAK[b.route];
  });

  const selected = candidates[0];
  const rationale = [
    `${selected.route} is the least-cost eligible route with sufficient capability and policy evidence.`,
    `Required quality ${request.requiredQualityScore}; route quality ${selected.capability.qualityScore}.`,
    `Task importance ${request.userImportance}; risk tier ${request.riskTier}; sensitivity ${request.dataSensitivity}.`,
  ];

  if (selected.route === 'API_BATCH') rationale.push('Deferred bulk processing is allowed and the latency budget accommodates the batch completion window.');
  if (selected.route === 'CHAT_WORK') rationale.push('The requested surface passed capacity, priority and personal credit checks. Recheck before execution.');
  if (selected.route === 'LOCAL') rationale.push('Local capability is sufficient, so no metered external route is justified.');
  if ((selected.route === 'API_BATCH' || selected.route === 'API_REALTIME') &&
      selected.capability.creditBenefit?.state === 'verified_available') {
    rationale.push('Verified, scoped benefit covers this estimate with paid fallback blocked; FinOps must still reserve and recheck the grant before dispatch.');
  }

  const confidence = selected.route === 'LOCAL' || selected.capability.costEvidence === 'fresh' ? 'high' : 'medium';

  return {
    status: 'ROUTED',
    selectedRoute: selected.route,
    rationale,
    rejectedRoutes,
    confidence,
    escalationReason: null,
  };
}
