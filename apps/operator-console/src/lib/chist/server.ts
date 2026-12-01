import { Client } from "pg";
import { extractContentText } from "../../../../../server/src/history/archive-text";

const project = "sbgfuanxiqepcoboxzcl";
const login = "comind_chist_console_test_login";
export const historyPath = "/conversations/history";

export function historyPreviewEnabled() {
  return process.env.VERCEL_ENV === "preview" &&
    process.env.NEXT_PUBLIC_CHIST_CONSOLE_TEST === "enabled" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "https://" + project + ".supabase.co";
}

export type HistoryRequest = { search: string | null; conversation: string | null; branch: string | null };

export async function readCertifiedHistory(subject: string, intent: HistoryRequest) {
  const binding = process.env.CHIST_TEST_DATABASE_URL;
  const ca = process.env.CHIST_TEST_DATABASE_CA;
  if (!historyPreviewEnabled() || !binding || !ca?.includes("-----BEGIN CERTIFICATE-----")) {
    throw new Error("Certified history Test binding unavailable");
  }
  const endpoint = new URL(binding);
  const direct = endpoint.hostname === "db." + project + ".supabase.co" && endpoint.username === login;
  const pooled = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(endpoint.hostname) &&
    endpoint.username === login + "." + project;
  if (endpoint.protocol !== "postgresql:" || !(direct || pooled) || endpoint.port !== "5432" ||
      endpoint.pathname !== "/postgres" || endpoint.search || endpoint.hash || !endpoint.password) {
    throw new Error("Invalid certified history Test binding");
  }
  const client = new Client({ connectionString: binding, ssl: { ca, rejectUnauthorized: true },
    connectionTimeoutMillis: 4_000, statement_timeout: 5_000, query_timeout: 6_000 });
  try {
    await client.connect();
    const { rows } = await client.query(
      "select comind_chist_console_test.read_history($1,$2,$3,$4) as history",
      [subject, intent.search, intent.conversation, intent.branch],
    );
    const history = rows[0]?.history;
    if (Array.isArray(history?.nodes)) {
      history.nodes = history.nodes.map(({ content, ...provenance }: { content: unknown; nodeId: string }) =>
        ({ ...provenance, text: extractContentText(content) }));
    }
    return history ?? null;
  } finally {
    await client.end();
  }
}
