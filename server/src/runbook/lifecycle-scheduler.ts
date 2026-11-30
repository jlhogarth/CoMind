import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { evaluateLifecycle, runLifecycleCheck, type LifecycleLedger } from './lifecycle.js';
import { createLifecycleLedger } from './lifecycle-ledger.js';
import { createGoogleRunBookAuth, createGoogleRunBookReader } from './lifecycle-google.js';

const testProject = 'sbgfuanxiqepcoboxzcl';
const schedulerLogin = 'comind_runbook_scheduler_login';
const intervalMs = 15 * 60_000;

export function getRunBookSchedulerConfig(environment: NodeJS.ProcessEnv) {
  if (environment.DRB_RUNBOOK_SCHEDULER !== 'test') return null;
  const { DRB_RUNBOOK_GOOGLE_DOC_ID: volumeId, DRB_RUNBOOK_DATABASE_URL: database,
    DRB_RUNBOOK_GOOGLE_CREDENTIALS_FILE: credentialsFile } = environment;
  if (!volumeId || !/^[A-Za-z0-9_-]{1,160}$/.test(volumeId) || !database || !credentialsFile) {
    throw new Error('RunBook Test scheduler requires a fixed document, dedicated database connection and Google credential configuration');
  }
  const url = new URL(database);
  const direct = url.hostname === `db.${testProject}.supabase.co` && url.username === schedulerLogin;
  const pooled = url.hostname.endsWith('.pooler.supabase.com') && url.username === `${schedulerLogin}.${testProject}`;
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !(direct || pooled)
    || url.pathname !== '/postgres' || url.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error('RunBook scheduler must use the verified TLS connection to CoMind Test');
  }
  return { volumeId, database, credentialsFile };
}

export async function runDueRunBookCheck(
  volumeId: string,
  readDueSlot: () => Promise<string>,
  ledger: LifecycleLedger,
  readDocument: Parameters<typeof runLifecycleCheck>[2],
) {
  const scheduledFor = await readDueSlot();
  return runLifecycleCheck({ volumeId, scheduledFor }, ledger, readDocument);
}

export async function runGitHubRunBookCheck(
  event: 'schedule' | 'workflow_dispatch',
  volumeId: string,
  readDueSlot: () => Promise<string>,
  ledger: LifecycleLedger,
  readDocument: Parameters<typeof runLifecycleCheck>[2],
) {
  const scheduledFor = await readDueSlot();
  const slot = { volumeId, scheduledFor };
  if (event === 'workflow_dispatch') {
    // Exercise the scoped reader even when this slot has no receipt.
    await ledger.find(slot);
    const evaluation = evaluateLifecycle(slot, new Date().toISOString(), {
      kind: 'received', ...await readDocument(),
    });
    return { event, scheduledFor, checkedAt: evaluation.checkedAt, size: evaluation.size, receiptId: null };
  }
  if (event !== 'schedule') throw new Error('Unsupported GitHub RunBook event');
  const { eventId, evaluation } = await runLifecycleCheck(slot, ledger, readDocument);
  return { event, scheduledFor, checkedAt: evaluation.checkedAt, size: evaluation.size, receiptId: eventId };
}

export async function verifyRunBookSchedulerIdentity(database: Pick<Pool, 'query'>) {
  const { rows } = await database.query<{ safe: boolean }>(
    `SELECT (
        current_user = $1 AND session_user = current_user
        AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      ) AS safe
      FROM pg_roles WHERE rolname = current_user`,
    [schedulerLogin],
  );
  if (rows[0]?.safe !== true) throw new Error('RunBook scheduler database identity rejected');
}

async function openRunBookScheduler(environment: NodeJS.ProcessEnv) {
  const config = getRunBookSchedulerConfig(environment);
  if (!config) return null;
  const credentials = JSON.parse(await readFile(config.credentialsFile, 'utf8')) as {
    type?: string; service_account_impersonation_url?: string;
  };
  if (credentials.type !== 'external_account' || !credentials.service_account_impersonation_url) {
    throw new Error('RunBook Test scheduler requires a federated Google Viewer service account');
  }
  const database = new URL(config.database);
  const ca = environment.DRB_RUNBOOK_DATABASE_CA;
  if (!ca?.includes('-----BEGIN CERTIFICATE-----')) throw new Error('RunBook Test database CA is missing');
  database.search = '';
  const pool = new Pool({ connectionString: database.toString(), ssl: { ca, rejectUnauthorized: true }, max: 2,
    connectionTimeoutMillis: 5_000, query_timeout: 15_000 });
  try {
    await verifyRunBookSchedulerIdentity(pool);
  } catch (error) {
    await pool.end();
    throw error;
  }
  const ledger = createLifecycleLedger(pool, 'scheduled');
  const readDocument = createGoogleRunBookReader(config.volumeId, createGoogleRunBookAuth(config.credentialsFile));
  const readDueSlot = async () => {
    const { rows } = await pool.query<{ due: Date }>('SELECT public.comind_runbook_lifecycle_due_at(now()) AS due');
    if (!rows[0]?.due) throw new Error('RunBook due slot unavailable');
    return rows[0].due.toISOString();
  };
  return { volumeId: config.volumeId, readDueSlot, ledger, readDocument, close: () => pool.end() };
}

export async function runGitHubRunBookOnce(environment: NodeJS.ProcessEnv) {
  const event = environment.GITHUB_EVENT_NAME;
  if (event !== 'schedule' && event !== 'workflow_dispatch') throw new Error('Unsupported GitHub RunBook event');
  const binding = await openRunBookScheduler(environment);
  if (!binding) throw new Error('RunBook Test binding is disabled');
  try {
    return await runGitHubRunBookCheck(event, binding.volumeId, binding.readDueSlot, binding.ledger, binding.readDocument);
  } finally {
    await binding.close();
  }
}

export async function startRunBookLifecycleScheduler(
  environment: NodeJS.ProcessEnv,
  onError: () => void,
  keepAlive = false,
) {
  const binding = await openRunBookScheduler(environment);
  if (!binding) return null;
  let running: Promise<void> | undefined;
  const tick = () => {
    if (running) return;
    running = runDueRunBookCheck(binding.volumeId, binding.readDueSlot, binding.ledger, binding.readDocument)
      .then(() => {}, onError).finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, intervalMs);
  if (!keepAlive) timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await running;
    await binding.close();
  };
}
