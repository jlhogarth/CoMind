import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import type { FoundryTerminalTestBinding } from './foundry-test-terminal.js';

export const FOUNDRY_HOST_NAMESPACE = 'foundry-ops-001-test';
export const FOUNDRY_HOST_DB_ROLE = 'foundry_ops_569_runner';
export const FOUNDRY_HOST_DRAIN_MS = 6_000;
const MAX_WINDOW_MS = 30 * 60 * 1_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{40}$/;
const KNOWN_SHARED_PROJECTS = new Set(['sbgfuanxiqepcoboxzcl', 'jpcfudugfavyqwkehbjf']);
const KNOWN_SHARED_RAILWAY = new Set(['f9371d64-57a4-4b2e-8665-84fe040ef90c', 'b10f2849-a859-48f1-9613-c731c38e2f33']);

const GCE_METADATA = 'http://169.254.169.254/computeMetadata/v1/';
const GCE_TEST_NAME = 'comind-foundry-569-test';
const GCE_TEST_PROJECT = 'comind-518105';
const GCE_TEST_PROJECT_NUMBER = '522091904893';

export type FoundryGceMetadata = {
  project: string; instance: string; instanceId: string; zone: string; machineType: string;
  serviceAccount: string; revision: string;
};

export async function readFoundryGceMetadata(): Promise<FoundryGceMetadata> {
  const paths = {
    project: 'project/project-id', instance: 'instance/name', instanceId: 'instance/id',
    zone: 'instance/zone', machineType: 'instance/machine-type',
    serviceAccount: 'instance/service-accounts/default/email', revision: 'instance/attributes/comind-foundry-revision',
  } as const;
  const entries = await Promise.all(Object.entries(paths).map(async ([name, path]) => {
    const response = await fetch(GCE_METADATA + path, {
      headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(1500),
    });
    if (!response.ok || response.headers.get('Metadata-Flavor') !== 'Google') {
      throw new Error('Cannot verify Google Compute Engine metadata');
    }
    return [name, (await response.text()).trim()] as const;
  }));
  return Object.fromEntries(entries) as FoundryGceMetadata;
}

export type HostedFoundryBinding = FoundryTerminalTestBinding & {
  grantId: string;
  supabaseProjectRef: string;
  headSha: string;
  baseSha: string;
};

export function readHostedFoundryBinding(raw: string): HostedFoundryBinding {
  let value: Partial<HostedFoundryBinding> | null = null;
  try { value = JSON.parse(raw) as Partial<HostedFoundryBinding> | null; } catch { /* fail closed below */ }
  if (!value || typeof value !== 'object'
      || ![value.taskId, value.projectId, value.profileId, value.authorizationDecisionId, value.grantId]
        .every(id => typeof id === 'string' && UUID.test(id))
      || typeof value.supabaseProjectRef !== 'string' || !/^[a-z0-9]{20}$/.test(value.supabaseProjectRef)
      || KNOWN_SHARED_PROJECTS.has(value.supabaseProjectRef)
      || typeof value.headSha !== 'string' || !SHA.test(value.headSha)
      || typeof value.baseSha !== 'string' || !SHA.test(value.baseSha)) {
    throw new Error('Foundry requires an exact isolated Test project, task, approval, grant and repository revision');
  }
  const target = typeof value.targetRef === 'string' && /^synthetic:issue569:hosted:([a-f0-9]{32})$/.exec(value.targetRef);
  if (!target || value.capabilityCode !== 'foundry.test.issue569.hosted.' + target[1]) {
    throw new Error('Foundry requires the one synthetic Test capability');
  }
  const { taskId, projectId, profileId, authorizationDecisionId, grantId, supabaseProjectRef, headSha, baseSha, targetRef, capabilityCode } =
    value as HostedFoundryBinding;
  return Object.freeze({ taskId, projectId, profileId, authorizationDecisionId, grantId,
    supabaseProjectRef, headSha, baseSha, targetRef, capabilityCode });
}

export function hostedFoundryDeadline(stopAt: string, now = Date.now()): number {
  const stop = Date.parse(stopAt);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(stopAt)
      || !Number.isFinite(stop) || new Date(stop).toISOString() !== stopAt.replace(/Z$/, '.000Z')
      || stop - now <= FOUNDRY_HOST_DRAIN_MS || stop - now > MAX_WINDOW_MS) {
    throw new Error('Foundry Test cutoff must allow startup and be at most 30 minutes away');
  }
  return stop;
}

// Emit fixed labels only. Driver errors can contain credentials or endpoints.
export function hostedFoundryReadinessReason(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === '28P01' || code === '28000') return 'database_authentication';
  if (code === '42501') return 'database_permission';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'database_dns';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT' ||
      code === 'ENETUNREACH' || code === 'EHOSTUNREACH') return 'database_transport';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID' || code === 'CERT_HAS_EXPIRED' ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
      code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY') return 'database_tls';
  return 'prerequisite_failed';
}

export async function waitForHostedFoundryPrerequisite(
  check: () => Promise<void>,
  deadline: number,
  stopping: () => boolean,
  now = Date.now,
  wait: (milliseconds: number) => Promise<void> = delay,
  report?: (reason: string) => void,
): Promise<boolean> {
  let previousReason: string | undefined;
  while (!stopping() && now() < deadline) {
    try {
      await check();
      return !stopping() && now() < deadline;
    } catch (error) {
      const reason = hostedFoundryReadinessReason(error);
      if (reason !== previousReason) {
        report?.(reason);
        previousReason = reason;
      }
      const remaining = deadline - now();
      if (stopping() || remaining <= 0) return false;
      await wait(Math.min(remaining, 2_000));
    }
  }
  return false;
}

export function hostedFoundryTaskQueue(taskId: string): string {
  return 'foundry-ops-001-test-' + taskId;
}

export function hostedFoundryWorkflowId(taskId: string): string {
  return 'foundry-ops-001-hosted-' + taskId;
}

export function hostedFoundryConfiguration(env: NodeJS.ProcessEnv, now = Date.now(), gce?: FoundryGceMetadata) {
  const provider = env.FOUNDRY_HOST_PROVIDER ?? 'railway';
  const common = env.FOUNDRY_HOST_TEST_ONLY === 'true' && env.FOUNDRY_HOST_ALLOW_PAID_MODELS === 'false'
    && env.FOUNDRY_HOST_TEST_ENABLED === 'true' && !env.DATABASE_URL && !env.OPENAI_API_KEY;
  if (provider === 'railway') {
    if (!common || !env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT_NAME !== 'test'
        || env.RAILWAY_ENVIRONMENT_ID !== env.FOUNDRY_HOST_EXPECTED_ENVIRONMENT_ID
        || !UUID.test(env.RAILWAY_ENVIRONMENT_ID) || KNOWN_SHARED_RAILWAY.has(env.RAILWAY_ENVIRONMENT_ID)) {
      throw new Error('Foundry requires a dedicated Railway Test environment and no default database or paid model credential');
    }
  } else if (provider === 'gce') {
    if (!common || !gce || gce.project !== GCE_TEST_PROJECT || gce.instance !== GCE_TEST_NAME
        || !/^[1-9][0-9]{0,19}$/.test(gce.instanceId) || gce.instanceId !== env.FOUNDRY_HOST_EXPECTED_GCE_INSTANCE_ID
        || !new RegExp(`^projects/${GCE_TEST_PROJECT_NUMBER}/zones/us-central1-[a-z]$`).test(gce.zone)
        || gce.machineType !== `projects/${GCE_TEST_PROJECT_NUMBER}/machineTypes/e2-micro`
        || gce.serviceAccount !== `${GCE_TEST_NAME}@${GCE_TEST_PROJECT}.iam.gserviceaccount.com`) {
      throw new Error('Foundry requires the verified dedicated Google Compute Engine Test instance');
    }
  } else {
    throw new Error('Unsupported Foundry Test host provider');
  }
  const binding = readHostedFoundryBinding(env.FOUNDRY_HOST_BINDING ?? '');
  if ((provider === 'gce' ? gce?.revision : env.RAILWAY_GIT_COMMIT_SHA) !== binding.headSha) {
    throw new Error('Deployed Foundry revision differs from the exact approved revision');
  }
  const address = env.FOUNDRY_HOST_TEMPORAL_ADDRESS ?? '';
  if (provider === 'gce' ? address !== '127.0.0.1:7233'
    : !/^foundry-ops-001-temporal(?:-[a-z0-9-]+)?\.railway\.internal:7233$/.test(address)) {
    throw new Error('Foundry requires the dedicated private Temporal endpoint');
  }
  const stopAt = env.FOUNDRY_HOST_TEST_STOP_AT ?? '';
  const cutoff = hostedFoundryDeadline(stopAt, now);
  const password = env.FOUNDRY_HOST_DB_PASSWORD;
  const ca = env.FOUNDRY_HOST_DB_CA;
  if (!password || !ca?.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error('Foundry requires the scoped Test login and trusted server certificate');
  }
  return { binding, address, stopAt, cutoff, password, ca };
}

export function createHostedFoundryPool(config: ReturnType<typeof hostedFoundryConfiguration>): Pool {
  return new Pool({
    host: 'db.' + config.binding.supabaseProjectRef + '.supabase.co',
    port: 5432, database: 'postgres', user: FOUNDRY_HOST_DB_ROLE,
    password: config.password, ssl: { ca: config.ca, rejectUnauthorized: true },
    max: 1, connectionTimeoutMillis: 3_000, idleTimeoutMillis: 5_000, statement_timeout: 4_000,
  });
}
