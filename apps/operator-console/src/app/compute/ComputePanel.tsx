'use client';

import { useEffect, useState } from 'react';
import {
  band,
  capacityStatus,
  capacityRejections,
  type Capacity,
  type Workload,
} from '../../../../../server/src/shared-capacity';

type Snapshot = Capacity & {
  plan: string;
  monthlyUsd: number;
  personalCredits: number | null;
  personalReload: string;
  apiBalanceUsd: number | null;
  walletDeltaUsd?: number;
  walletAuthorizedUsd?: number;
  grantUsd: number | null;
  grantUsedUsd: number | null;
  grantExpiry: string | null;
  apiReload: string;
  purchasedApiUsd: number | null;
  apiNote: string;
  fundingVerified: boolean;
};
type Week = {
  cutoff: string;
  runs: string;
  failed: string;
  cancelled: string;
  receipts: string;
  costs: string | null;
};
type Report = { observations: Snapshot[]; weeks: Week[] };
const usd = (n: number | null | undefined) =>
  n == null ? 'Unknown' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 });
const date = (s: string | null | undefined) =>
  s?.length === 10
    ? s
    : s
      ? new Date(s).toLocaleString('en-US', {
          timeZone: 'America/Indiana/Indianapolis',
          dateStyle: 'medium',
          timeStyle: 'short',
        }) + ' ET'
      : 'Unknown';
const priorities: Record<Workload, string> = {
  discretionary: 'Discretionary research',
  administration: 'Administration',
  engineering: 'Engineering',
  acceptance: 'Essential acceptance',
  recovery: 'Recovery',
  continuity: 'Continuity only',
};
const labels = {
  normal: 'Normal',
  prioritize: 'Prioritize delivery',
  engineering: 'Engineering first',
  essential: 'Essential work',
  continuity: 'Continuity only',
  unknown: 'Unknown',
};
function metric(title: string, value: string, detail: string) {
  return (
    <div className="metric">
      <span className="muted">{title}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}
function validReport(r: Report) {
  const num = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  return (
    Array.isArray(r?.weeks) &&
    r.weeks.length <= 4 &&
    r.weeks.every(
      (w) =>
        /^\d{4}-\d{2}-\d{2}$/.test(w?.cutoff) &&
        [w.runs, w.failed, w.cancelled, w.receipts].every(
          (v) => typeof v === 'string' && /^\d+$/.test(v),
        ) &&
        (w.costs == null ||
          w.costs === 'unknown' ||
          (typeof w.costs === 'string' && num(Number(w.costs)))),
    ) &&
    Array.isArray(r.observations) &&
    r.observations.length <= 2 &&
    r.observations.every(
      (o) =>
        [
          o?.plan,
          o?.personalReload,
          o?.apiReload,
          o?.apiNote,
          o?.current?.observedAt,
          o?.current?.refreshAt,
        ].every((v) => typeof v === 'string') &&
        num(o.current.remainingPct) &&
        o.current.remainingPct <= 100 &&
        num(o.monthlyUsd) &&
        [
          o.grantUsd,
          o.apiBalanceUsd,
          o.grantUsedUsd,
          o.personalCredits,
          o.savedResets,
          o.walletDeltaUsd,
          o.walletAuthorizedUsd,
        ].every((v) => v == null || num(v)) &&
        [o.grantExpiry, o.earliestExpiry].every((v) => v == null || typeof v === 'string'),
    )
  );
}

export default function ComputePanel({ initial }: { initial?: Report }) {
  const [report, setReport] = useState(initial);
  const [error, setError] = useState(false);
  const [workload, setWorkload] = useState<Workload>('engineering');
  const [points, setPoints] = useState('2');
  const [reserved, setReserved] = useState('0');
  const [scenario, setScenario] = useState('');
  const [now, setNow] = useState('');
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString());
    tick();
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  }, []);
  const [s, p] = report?.observations ?? [];
  const input = s && { ...s, previous: p?.current };
  const at = s?.current.observedAt;
  const status = capacityStatus(input, at ?? '');
  const live = capacityStatus(input, now);
  const amount = scenario === '' ? s?.current.remainingPct : Number(scenario);
  const simulation =
    input && amount != null
      ? {
          ...input,
          current: { ...input.current, remainingPct: amount },
          previous: scenario === '' ? input.previous : undefined,
        }
      : undefined;
  const reasons = capacityRejections(
    simulation,
    {
      surface: 'codex',
      workload,
      reservedPoints: reserved === '' ? NaN : Number(reserved),
      standardMaxPoints: Number(points),
      paidFallbackBlocked: true,
    },
    at ?? '',
  );
  const weeks = report?.weeks ?? [];
  const max = Math.max(1, ...weeks.map((w) => Number(w.runs)));
  return (
    <div className="capacity">
      <main>
        <header>
          <div>
            <p className="tag">CoMind · Development / Test</p>
            <h1>Compute capacity</h1>
            <p className="muted">Private FinOps snapshot · {date(at)}</p>
          </div>
          <label className="import">
            Load a private Test export
            <input
              type="file"
              accept=".json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  if (file.size > 100000) throw Error();
                  const value = JSON.parse(await file.text());
                  if (!validReport(value)) throw Error();
                  setReport(value);
                  setScenario('');
                  setError(false);
                } catch {
                  setError(true);
                }
              }}
            />
          </label>
        </header>
        {error && (
          <p role="alert" className="note">
            Invalid export. The previous snapshot is still displayed.
          </p>
        )}
        {!s ? (
          <section>
            <h2>Waiting for a private snapshot</h2>
            <p>
              Load the JSON from the Test FinOps capacity query. Processing stays in this tab. No billing
              or reset action is available.
            </p>
          </section>
        ) : (
          <>
            <div className="pair">
              <section className="focus">
                <p className="tag">
                  {s.plan} · {usd(s.monthlyUsd)} / month
                </p>
                <strong>{s.current.remainingPct}% weekly capacity left</strong>
                <div className="track">
                  <i style={{ width: s.current.remainingPct + '%' }} />
                </div>
                <p>{labels[status.band]} · ChatGPT and Codex</p>
                <small>
                  Next refresh shown at observation
                  <br />
                  {date(s.current.refreshAt)}
                </small>
              </section>
              <section>
                <h2>Outlook</h2>
                <p>
                  {status.pointsPerDay == null
                    ? 'Burn rate unknown. Two readings at least an hour apart in the same window are required.'
                    : status.pointsPerDay.toFixed(2) + ' percentage points per day'}
                </p>
                <p>
                  {status.beforeRefresh
                    ? 'Projected exhaustion ' + date(status.exhaustionAt)
                    : status.beforeRefresh === false
                      ? 'Current pace lasts through refresh.'
                      : 'No reliable exhaustion forecast yet.'}
                </p>
                <div className="note">
                  {!live.valid
                    ? 'Historical snapshot. Refresh the meter before routing shared work.'
                    : 'Recent observation. Check outstanding usage before dispatch.'}
                </div>
              </section>
            </div>
            <div className="metrics">
              {metric(
                'Personal credits',
                String(s.personalCredits ?? 'Unknown'),
                'Reload ' + s.personalReload,
              )}
              {metric(
                'Saved resets',
                String(s.savedResets ?? 'Unknown'),
                s.savedResets ? 'Earliest expiry ' + date(s.earliestExpiry) : 'No expiry confirmed',
              )}
              {metric('API grant used', usd(s.grantUsedUsd), 'Issued ' + usd(s.grantUsd))}
              {metric('API credit balance', usd(s.apiBalanceUsd), 'Recharge ' + s.apiReload)}
            </div>
            {s.walletDeltaUsd != null &&
              s.walletAuthorizedUsd != null &&
              s.walletDeltaUsd > s.walletAuthorizedUsd && (
                <div role="alert" className="note">
                  TinyFish wallet decrease {usd(s.walletDeltaUsd)} exceeded the{' '}
                  {usd(s.walletAuthorizedUsd)} authorization by{' '}
                  {usd(s.walletDeltaUsd - s.walletAuthorizedUsd)}. Hold further metered browser work.
                </div>
              )}
            <div className="pair">
              <section>
                <p className="tag">Scenario only</p>
                <h2>Check a planned workload</h2>
                <label>
                  Priority
                  <select value={workload} onChange={(e) => setWorkload(e.target.value as Workload)}>
                    {Object.entries(priorities).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="row">
                  {[
                    ['Remaining %', scenario, setScenario],
                    ['Reserved points', reserved, setReserved],
                    ['Maximum points', points, setPoints],
                  ].map(([l, v, set]) => (
                    <label key={String(l)}>
                      {String(l)}
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        placeholder={String(s.current.remainingPct)}
                        value={String(v)}
                        onChange={(e) => (set as (n: string) => void)(e.target.value)}
                      />
                    </label>
                  ))}
                </div>
                <div aria-live="polite" className={reasons.length ? 'note' : 'output'}>
                  {reasons.length
                    ? 'Hold · ' + reasons[0].replaceAll('_', ' ')
                    : 'Fits the capacity policy · ' +
                      labels[band(Number(amount) - Number(reserved) - Number(points))]}
                </div>
                <small>
                  Standard speed, assuming a verified credit stop. This estimate cannot authorize a
                  dispatch.
                </small>
              </section>
              <section>
                <h2>Funding and resets</h2>
                <p>{s.apiNote}</p>
                <p>
                  Grant expiry · {date(s.grantExpiry)} · Purchased portion {usd(s.purchasedApiUsd)}
                </p>
                <p>
                  Manual reset eligibility at observation ·{' '}
                  {status.manualReset ? 'Eligible' : 'Not confirmed'}
                </p>
                <p>
                  Assistant reset · {status.assistantReset ? 'Eligible with authority' : 'Not confirmed'}
                </p>
                <p className="muted">
                  Instant purchases are paused. Recheck the provider after each reset. Personal credits
                  and API dollars are separate.
                </p>
                <div className="note">
                  No paid fallback. Verify grant scope, reservation and spending stop before routing.
                </div>
              </section>
            </div>
          </>
        )}
        {!!weeks.length && (
          <section>
            <p className="tag">FinOps · Weekly evidence</p>
            <h2>Development activity</h2>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      'Cutoff · UTC',
                      'Actions runs',
                      'Failed',
                      'Cancelled',
                      'Test receipts',
                      'API cost',
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((w) => (
                    <tr key={w.cutoff}>
                      <td>{w.cutoff}</td>
                      <td>
                        <span className="smallbar" style={{ width: (85 * Number(w.runs)) / max }} />
                        {w.runs}
                      </td>
                      <td>{w.failed}</td>
                      <td>{w.cancelled}</td>
                      <td>{w.receipts}</td>
                      <td>
                        {w.costs && Number.isFinite(Number(w.costs)) ? usd(Number(w.costs)) : 'Unknown'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">
              Each cutoff excludes the date shown. Workflow counts cannot establish subscription burn.
              Provider costs may be covered by grants. Missing costs remain unknown.
            </p>
          </section>
        )}
        {s && (
          <section>
            <h2>Subscription decision</h2>
            <p>
              Retain the current tier pending measured capacity constraints. A Pro 200 upgrade from Pro
              100 costs $100 more per month.
            </p>
            <small>
              Track delays caused by exhausted capacity, administrative usage and accepted milestones
              over four full weeks. Compare verified monthly value recovered with the extra subscription
              cost. Never count unused grants as savings.
            </small>
          </section>
        )}
        <small>
          CoMind · GOV-DEV-016 · Planning only · No model calls, purchases or automatic resets
        </small>
      </main>
    </div>
  );
}
