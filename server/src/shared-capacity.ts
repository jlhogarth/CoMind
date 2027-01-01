// Test planning only. Percentage points, purchased credits and USD are never interchangeable.
export type Workload =
  | 'discretionary'
  | 'administration'
  | 'engineering'
  | 'acceptance'
  | 'recovery'
  | 'continuity';
export type Surface = 'codex' | 'reasoning' | 'voice' | 'image' | 'instant_text';
export interface Reading {
  observedAt: string;
  refreshAt: string;
  remainingPct: number;
  accountRef: string;
  sourceRef: string;
  // Changes on a reset, plan change or other discontinuity.
  windowRef: string;
}
export interface Capacity {
  current: Reading;
  previous?: Reading;
  savedResets: number | null;
  earliestExpiry: string | null;
  assistantResetEnabled: boolean;
  awaitingResetReadback: boolean;
}
export interface WorkPlan {
  workload: Workload;
  surface: Surface;
  standardMaxPoints: number;
  reservedPoints: number;
  paidFallbackBlocked: boolean;
  instantOnly?: boolean;
  acceleration?: {
    includedMultiplier: number;
    creditMultiplier: number;
    standardSeconds: number;
    acceleratedSeconds: number;
    approved: boolean;
    justification: string;
    rateSource: string;
  };
}

const hour = 3600000;
const percent = (v: number) => Number.isFinite(v) && v >= 0 && v <= 100;
const timestamp = (s: string) =>
  typeof s === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;
const named = (s: string) => typeof s === 'string' && !!s.trim();
const priorities: Workload[] = [
  'discretionary',
  'administration',
  'engineering',
  'acceptance',
  'recovery',
  'continuity',
];
const surfaces: Surface[] = ['codex', 'reasoning', 'voice', 'image', 'instant_text'];

export function band(points: number) {
  if (!percent(points)) return 'unknown';
  return points >= 60
    ? 'normal'
    : points >= 30
      ? 'prioritize'
      : points >= 15
        ? 'engineering'
        : points >= 5
          ? 'essential'
          : 'continuity';
}

function usable(row: Reading) {
  return (
    row &&
    named(row.sourceRef) &&
    named(row.accountRef) &&
    named(row.windowRef) &&
    percent(row.remainingPct) &&
    timestamp(row.observedAt) < timestamp(row.refreshAt)
  );
}

export function capacityStatus(data: Capacity | undefined, decisionAt: string) {
  const now = timestamp(decisionAt);
  const current = data?.current;
  if (
    !data ||
    !current ||
    !usable(current) ||
    !Number.isFinite(now) ||
    data.awaitingResetReadback !== false ||
    timestamp(current.observedAt) > now ||
    now - timestamp(current.observedAt) > hour ||
    timestamp(current.refreshAt) <= now
  ) {
    return {
      valid: false,
      band: 'unknown',
      pointsPerDay: null,
      exhaustionAt: null,
      beforeRefresh: null,
      manualReset: false,
      assistantReset: false,
      expiresSoon: false,
    } as const;
  }
  const prev = data.previous;
  const elapsed = prev ? timestamp(current.observedAt) - timestamp(prev.observedAt) : 0;
  const rate =
    prev &&
    usable(prev) &&
    elapsed >= hour &&
    prev.accountRef === current.accountRef &&
    prev.windowRef === current.windowRef &&
    timestamp(prev.refreshAt) === timestamp(current.refreshAt) &&
    prev.remainingPct >= current.remainingPct
      ? ((prev.remainingPct - current.remainingPct) * 24 * hour) / elapsed
      : null;
  const empty =
    rate !== null && rate > 0
      ? timestamp(current.observedAt) + (current.remainingPct * 24 * hour) / rate
      : null;
  const expiry = timestamp(data.earliestExpiry ?? '');
  const saved = Number.isSafeInteger(data.savedResets) && (data.savedResets ?? 0) > 0 && expiry > now;
  const expiresSoon = saved && expiry - now <= 48 * hour;
  return {
    valid: true,
    band: band(current.remainingPct),
    pointsPerDay: rate,
    exhaustionAt:
      empty !== null && empty <= timestamp(current.refreshAt) ? new Date(empty).toISOString() : null,
    beforeRefresh: empty === null ? null : empty < timestamp(current.refreshAt),
    manualReset: saved && current.remainingPct < (expiresSoon ? 100 : 80),
    assistantReset: saved && data.assistantResetEnabled === true && current.remainingPct <= 10,
    expiresSoon,
  } as const;
}

export function capacityRejections(
  data: Capacity | undefined,
  plan: WorkPlan | undefined,
  decisionAt: string,
) {
  if (
    !plan ||
    !priorities.includes(plan.workload) ||
    !surfaces.includes(plan.surface) ||
    !percent(plan.standardMaxPoints) ||
    !percent(plan.reservedPoints)
  )
    return ['work_plan_required'];
  if (plan.paidFallbackBlocked !== true) return ['personal_credit_spillover_uncontrolled'];
  if (plan.surface === 'instant_text') {
    return plan.instantOnly === true && !plan.acceleration && plan.standardMaxPoints === 0
      ? []
      : ['instant_text_only_required'];
  }
  if (plan.standardMaxPoints <= 0) return ['positive_capacity_bound_required'];
  const status = capacityStatus(data, decisionAt);
  if (!data || !status.valid) return ['fresh_shared_capacity_required'];
  const speed = plan.acceleration;
  if (
    speed !== undefined &&
    (!speed ||
      speed.approved !== true ||
      !named(speed.justification) ||
      !named(speed.rateSource) ||
      !Number.isFinite(speed.includedMultiplier) ||
      speed.includedMultiplier < 1 ||
      !Number.isFinite(speed.creditMultiplier) ||
      speed.creditMultiplier < 1 ||
      !Number.isFinite(speed.standardSeconds) ||
      !Number.isFinite(speed.acceleratedSeconds) ||
      speed.acceleratedSeconds <= 0 ||
      speed.acceleratedSeconds >= speed.standardSeconds ||
      !['codex', 'reasoning'].includes(plan.surface))
  )
    return ['acceleration_economics_required'];
  const left =
    data.current.remainingPct -
    plan.reservedPoints -
    plan.standardMaxPoints * (speed?.includedMultiplier ?? 1);
  if (left < 0) return ['shared_allowance_insufficient'];
  // Protect the next band even if the proposed job would cross the threshold.
  const minPriority = left >= 60 ? 0 : left >= 30 ? 1 : left >= 15 ? 2 : left >= 5 ? 3 : 5;
  const priority = priorities.indexOf(plan.workload);
  if (priority < minPriority || (status.beforeRefresh && priority < 2))
    return ['reserve_for_higher_priority'];
  if (speed && (left < 30 || status.beforeRefresh)) return ['standard_speed_required'];
  return [];
}
