import postgres from "npm:postgres@3.4.7";
import { authenticate } from "./auth.ts";
import {
  command,
  drain,
  Invalid,
  type Owner,
  type Row,
  type Store,
  tools,
} from "./engine.ts";

declare const EdgeRuntime: { waitUntil: (p: Promise<void>) => void };
const origin = "https://xqpbvkoidkpdgjwzlpxh.supabase.co";
const audience = origin + "/functions/v1/outcomes-646/mcp";
const headers = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
  "X-Content-Type-Options": "nosniff",
};
function reply(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: status === 401
      ? { ...headers, "WWW-Authenticate": "Bearer" }
      : headers,
  });
}
class Denied extends Error {}
let pool: ReturnType<typeof postgres> | undefined;
const transact: Store = async (owner, change) => {
  const url = Deno.env.get("SUPABASE_DB_URL");
  if (!url || Deno.env.get("SUPABASE_URL") !== origin) throw new Denied();
  const db = pool ??= postgres(url, {
    max: 1,
    prepare: false,
    connect_timeout: 5,
    idle_timeout: 10,
    onnotice: () => {},
  });
  return await db.begin(async (sql) => {
    await sql`set local role outcomes_646_worker`;
    await sql`set local statement_timeout='4s'`;
    const [row] = await sql`select j.version, j.snapshot, e.targets
     from outcomes_646.journal j join outcomes_646.enrollment e using(run_id)
     where e.run_id=${owner.runId} and e.attempt=${owner.attempt}
      and e.merge_sha=${owner.sha} and clock_timestamp()<to_timestamp(${owner.expires})
     for update of j`;
    if (!row) throw new Denied();
    const rows: Row[] = row.snapshot;
    const { event, value } = await change(rows, row.targets);
    if (event) {
      const state = JSON.stringify(rows);
      const written =
        await sql`update outcomes_646.journal set version=version+1,snapshot=${state}::text::jsonb,updated_at=clock_timestamp()
       where run_id=${owner.runId} and version=${row.version} returning version`;
      if (written.length !== 1) throw new Denied();
      await sql`insert into outcomes_646.evidence(run_id,version,event,details)
       values(${owner.runId},${
        written[0].version
      },${event},${state}::text::jsonb)`;
    }
    return value;
  });
};
async function handler(req: Request, stopOnClaim: boolean) {
  const path = new URL(req.url).pathname;
  if (
    path !== "/outcomes-646/mcp" && path !== "/functions/v1/outcomes-646/mcp"
  ) return reply(404, { error: "Not found" });
  if (req.headers.has("origin")) {
    return reply(403, { error: "Browser origin denied" });
  }
  if (req.method !== "POST") return reply(405, undefined);
  let owner: Owner;
  try {
    owner = await authenticate(req, audience);
  } catch {
    return reply(401, { error: "Unauthorized" });
  }
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return reply(415, undefined);
  }
  if (Number(req.headers.get("content-length")) > 16384) {
    return reply(413, undefined);
  }
  try {
    const raw = await req.text();
    if (raw.length > 16384) return reply(413, undefined);
    const { jsonrpc, id, method, params } = JSON.parse(raw);
    if (jsonrpc !== "2.0") return reply(400, undefined);
    const result = (result: unknown) => reply(200, { jsonrpc, id, result });
    if (method !== "tools/call") {
      await transact(owner, () => ({}));
      if (method === "initialize") {
        return result({
          protocolVersion:
            ["2025-06-18", "2025-11-25"].includes(params?.protocolVersion)
              ? params.protocolVersion
              : "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "comind-646-machine-test", version: "1.0.0" },
        });
      }
      if (method === "notifications/initialized" && id === undefined) {
        return reply(202, undefined);
      }
      if (method === "ping") return result({});
      if (method === "tools/list") return result({ tools });
      return reply(200, {
        jsonrpc,
        id,
        error: { code: -32601, message: "Unknown method" },
      });
    }
    try {
      const value = await transact(
        owner,
        (rows, targets) =>
          command(rows, targets, params?.name, params?.arguments),
      );
      if (
        params.name === "steer" || params.name === "status" ||
        params.name === "delegate_chain"
      ) {
        EdgeRuntime.waitUntil(
          drain(owner, transact, undefined, stopOnClaim).catch((e) => {
            console.warn(
              e instanceof Denied ? "inactive grant" : "worker interrupted",
            );
          }),
        );
      }
      return result({
        content: [{ type: "text", text: JSON.stringify(value) }],
        isError: false,
      });
    } catch (e) {
      if (e instanceof Invalid) {
        return result({
          content: [{ type: "text", text: e.message }],
          isError: true,
        });
      }
      throw e;
    }
  } catch (e) {
    if (e instanceof Denied) return reply(403, { error: "No current grant" });
    if (e instanceof SyntaxError) return reply(400, undefined);
    console.error(
      "Journal unavailable",
      e instanceof postgres.PostgresError ? e.code : "runtime",
    );
    return reply(503, { error: "Unavailable" });
  }
}
export function serve(stopOnClaim: boolean) {
  Deno.serve((req: Request) => handler(req, stopOnClaim));
}
