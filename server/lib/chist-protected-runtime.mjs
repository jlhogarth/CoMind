import { Pool } from 'pg';
import { z } from 'zod';
import { createArchiveChat } from './chist-archive-chat.mjs';

const testRef = 'sbgfuanxiqepcoboxzcl';
const login = 'comind_chist_chat_test_login';
const projectId = '8ac9fab3-35df-48fb-b1df-95285fee9dc0';
const authEndpoint = `https://${testRef}.supabase.co/auth/v1/user`;
const ownerIdSchema = z.string().uuid();

function bindingUrl(value) {
  try {
    return new URL(value);
  } catch {
    throw new Error('Invalid protected archive Chat Test binding');
  }
}

function readBinding(env) {
  const origin = bindingUrl(env.CHIST_CHAT_TEST_ORIGIN);
  const endpoint = bindingUrl(env.CHIST_CHAT_TEST_DATABASE_URL);
  const ownerId = ownerIdSchema.parse(env.CHIST_CHAT_TEST_OWNER_ID);
  const expiresAt = Date.parse(env.CHIST_CHAT_TEST_EXPIRES_AT);
  const ca = env.CHIST_CHAT_TEST_DATABASE_CA;
  const key = env.CHIST_CHAT_TEST_SUPABASE_KEY;
  const direct = endpoint.hostname === `db.${testRef}.supabase.co` && endpoint.username === login;
  const pooled = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(endpoint.hostname) &&
    endpoint.username === `${login}.${testRef}`;
  if (env.CHIST_CHAT_TEST !== 'enabled' || origin.origin !== env.CHIST_CHAT_TEST_ORIGIN ||
      origin.protocol !== 'https:' || origin.port || !origin.hostname.includes('.') ||
      /(^|\.)(localhost|local|internal)$/.test(origin.hostname) ||
      /^\[|^\d+(\.\d+){3}$/.test(origin.hostname) ||
      endpoint.protocol !== 'postgresql:' || !(direct || pooled) ||
      endpoint.port !== '5432' || endpoint.pathname !== '/postgres' || endpoint.search ||
      endpoint.hash || !endpoint.password || !ca?.includes('-----BEGIN CERTIFICATE-----') ||
      !key?.startsWith('sb_publishable_') || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error('Invalid protected archive Chat Test binding');
  }
  return { origin: origin.origin, connectionString: endpoint.href, ca, ownerId, expiresAt, key };
}

export function createProtectedArchiveChat({
  env = process.env,
  registerConversationRoutes,
  fetchUser = fetch,
  makePool = options => new Pool(options),
}) {
  const { origin, connectionString, ca, ownerId, expiresAt, key } = readBinding(env);
  const pool = makePool({
    connectionString, ssl: { ca, rejectUnauthorized: true }, max: 4,
    connectionTimeoutMillis: 4_000, statement_timeout: 5_000, query_timeout: 6_000,
    idle_in_transaction_session_timeout: 8_000,
  });
  const app = createArchiveChat({
    origin,
    registerConversationRoutes,
    async authenticate(request) {
      const token = /^Bearer (\S{1,4096})$/i.exec(request.headers.authorization ?? '')?.[1];
      if (!token || Date.now() >= expiresAt) return null;
      const response = await fetchUser(authEndpoint, {
        headers: { apikey: key, authorization: `Bearer ${token}` },
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4_000),
      });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new Error('Canonical Test sign-in could not be verified');
      const user = await response.json();
      return user?.id === ownerId ? { ownerId, projectId } : null;
    },
    async lookup(_transaction, context) {
      // The handoff re-reads the certified owner binding and source inside this transaction.
      return { ...context, enabled: true, environment: 'test', expiresAt };
    },
    async transaction(work) {
      const client = await pool.connect();
      let discard;
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        const { rows: [role] } = await client.query(`
          SELECT current_user::text AS current_role, r.rolname, r.rolcanlogin,
                 r.rolsuper OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR
                 r.rolreplication OR r.rolbypassrls AS privileged,
                 EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS has_memberships
          FROM pg_catalog.pg_roles r WHERE r.rolname = session_user
        `);
        if (role?.current_role !== login || role.rolname !== login || !role.rolcanlogin ||
            role.privileged !== false || role.has_memberships !== false) {
          throw new Error('Unexpected archive Chat Test database role');
        }
        const result = await work(client);
        if (Date.now() >= expiresAt) throw Object.assign(new Error('Test enrollment expired'), { statusCode: 404 });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          discard = rollbackError;
        }
        throw error;
      } finally {
        client.release(discard);
      }
    },
  });
  app.addHook('onClose', () => pool.end());
  return app;
}
