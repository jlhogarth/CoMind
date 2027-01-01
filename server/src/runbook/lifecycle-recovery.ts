import { readFile } from 'node:fs/promises';
import { Compute, Impersonated } from 'google-auth-library';
import { Pool } from 'pg';
import { evaluateLifecycle, type LifecycleSlot, type LifecycleEvaluation } from './lifecycle.js';
import { createGoogleRunBookReader, docsReadonlyScope } from './lifecycle-google.js';

const login = 'comind_runbook_recovery_login';
const testRef = 'sbgfuanxiqepcoboxzcl';
const project = 'comind-518105';
const worker = `comind-drb-recovery@${project}.iam.gserviceaccount.com`;
const viewer = `comind-drb-runbook-viewer@${project}.iam.gserviceaccount.com`;

type Result = { outcome: 'inactive' | 'measure' | 'primary_present' | 'replayed' | 'measurement_failed' | 'recovered'; receiptId?: string };
type Check = (slot: string, size?: LifecycleEvaluation['size'], units?: number | null) => Promise<Result>;
type ReadDocument = ReturnType<typeof createGoogleRunBookReader>;

export async function runRecoveryCheck(
  slot: LifecycleSlot, check: Check, readDocument: ReadDocument, clock = () => new Date().toISOString(),
) {
  const state = await check(slot.scheduledFor);
  if (state.outcome !== 'measure') return state;
  const document = await readDocument().catch(() => null);
  const evaluation = evaluateLifecycle(slot, clock(), document
    ? { kind: 'received', ...document } : { kind: 'unavailable' });
  return check(slot.scheduledFor, evaluation.size, evaluation.approximateUtf16Units);
}

export function getRecoveryConfig(env: NodeJS.ProcessEnv) {
  if (env.DRB_RUNBOOK_RECOVERY !== 'test') return null;
  const raw = env.DRB_RUNBOOK_RECOVERY_DATABASE_URL;
  const caFile = env.DRB_RUNBOOK_RECOVERY_DATABASE_CA_FILE;
  if (!raw || !caFile) throw new Error('RunBook recovery database binding missing');
  const url = new URL(raw);
  const direct = url.hostname === `db.${testRef}.supabase.co` && url.username === login;
  const pooled = url.hostname.endsWith('.pooler.supabase.com') && url.username === `${login}.${testRef}`;
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !(direct || pooled) || url.pathname !== '/postgres'
    || url.searchParams.get('sslmode') !== 'verify-full') throw new Error('RunBook recovery requires the scoped Test database');
  url.search = '';
  return { connectionString: url.toString(), caFile };
}

async function metadata(path: string) {
  const response = await fetch(`http://metadata.google.internal/computeMetadata/v1/${path}`, {
    headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok || response.headers.get('metadata-flavor') !== 'Google') throw new Error('Cloud Run identity unavailable');
  return (await response.text()).trim();
}

export async function runCloudRunRecoveryOnce(env: NodeJS.ProcessEnv) {
  const config = getRecoveryConfig(env);
  if (!config) return { outcome: 'disabled' };
  if (env.CLOUD_RUN_JOB !== 'comind-drb-recovery' || !env.CLOUD_RUN_EXECUTION) throw new Error('Recovery Cloud Run job required');
  const [projectId, account] = await Promise.all([metadata('project/project-id'), metadata('instance/service-accounts/default/email')]);
  if (projectId !== project || account !== worker) throw new Error('Recovery Cloud Run identity rejected');

  const ca = await readFile(config.caFile, 'utf8');
  const pool = new Pool({ connectionString: config.connectionString, ssl: { ca, rejectUnauthorized: true },
    max: 1, connectionTimeoutMillis: 5000, query_timeout: 12000, statement_timeout: 10000 });
  try {
    const identity = await pool.query<{ safe: boolean }>(
      `SELECT current_user = $1 AND session_user = current_user
        AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS safe
        FROM pg_roles WHERE rolname = current_user`, [login]);
    if (identity.rows[0]?.safe !== true) throw new Error('Recovery database identity rejected');
    const due = await pool.query<{ volume_id: string; generation: string; due_at: Date }>('SELECT * FROM comind_drb_test.recovery_due_bound()');
    if (due.rows.length !== 1) return { outcome: 'inactive' };
    const [{ volume_id: volumeId, generation, due_at: dueAt }] = due.rows;
    if (!/^[1-9][0-9]*$/.test(generation)) throw new Error('RunBook recovery binding generation unavailable');
    const auth = new Impersonated({ sourceClient: new Compute(), targetPrincipal: viewer,
      targetScopes: [docsReadonlyScope], lifetime: 300 });
    const result = await runRecoveryCheck({ volumeId, scheduledFor: dueAt.toISOString() }, async (slot, size, units) => {
      const { rows } = await pool.query<{ result: Result }>(
        'SELECT comind_drb_test.recovery_check_bound($1::text,$2::bigint,$3::timestamptz,$4::text,$5::bigint) AS result',
        [volumeId, generation, slot, size ?? null, units ?? null]);
      return rows[0].result;
    }, createGoogleRunBookReader(volumeId, async () => (await auth.getAccessToken()).token ?? null));
    return { ...result, bindingGeneration: generation, scheduledFor: dueAt.toISOString(), execution: env.CLOUD_RUN_EXECUTION };
  } finally {
    await pool.end();
  }
}
