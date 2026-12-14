import { createRemoteJWKSet, jwtVerify } from "npm:jose@6.3.1";

const issuer = "https://token.actions.githubusercontent.com";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"));
const repository = "jlhogarth/CoMind";
const ref = "refs/pull/645/merge";
const expected = {
  repository,
  repository_id: "1028814081",
  actor_id: "83435038",
  event_name: "pull_request",
  ref,
  base_ref: "main",
  head_ref: "issue-643-agcol-004",
};

// The caller must also reconcile this identity with the live, separately pinned Test assignment.
export async function authenticate(req: Request, audience: string) {
  try {
    const header = req.headers.get("authorization") ?? "";
    const bearer = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(header);
    if (!bearer || !audience.trim()) throw new Error();
    const { payload } = await jwtVerify(bearer[1], keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["iat", "exp"],
      maxTokenAge: 300,
    });
    const { run_id: runId, run_attempt: attempt, sha, iat, exp } = payload;
    if (
      payload.aud !== audience ||
      Object.entries(expected).some(([name, value]) => payload[name] !== value) ||
      typeof runId !== "string" || !/^[1-9][0-9]{0,18}$/.test(runId) ||
      typeof attempt !== "string" || !/^[1-9][0-9]{0,9}$/.test(attempt) ||
      typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha) ||
      typeof iat !== "number" || !Number.isSafeInteger(iat) ||
      typeof exp !== "number" || !Number.isSafeInteger(exp) ||
      exp <= iat || exp - iat > 300
    ) throw new Error();
    const lane = ["author","review"].find(x=>payload.workflow_ref===repository+"/.github/workflows/agcol004-live-"+x+".yml@"+ref)
    if(!lane || attempt!=="1" || payload.runner_environment!=="github-hosted" || payload.workflow_sha!==sha) throw new Error()
    return {runId,sha,lane};
  } catch {
    // Never expose the original JOSE error or token material to the caller.
    throw new Error("Unauthorized");
  }
}


import postgres from "npm:postgres@3.4.7"
const origin="https://sbgfuanxiqepcoboxzcl.supabase.co"
const base=origin+"/functions/v1/agcol004-live"
const sql=postgres(Deno.env.get("SUPABASE_DB_URL")!,{prepare:false,max:1,connect_timeout:5})
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}})
Deno.serve(async req=>{
 if(req.method!=="POST"||req.headers.has("origin")||Deno.env.get("SUPABASE_URL")!==origin||
    !req.headers.get("content-type")?.startsWith("application/json")||Number(req.headers.get("content-length")??99999)>16384)return reply({},403)
 let id
 try {id=await authenticate(req,base)}catch{return reply({},401)}
 try {
  const {agent,answer=null,stamp=null}=await req.json()
  if(!(id.lane==="review"?["PROOF"]:["RADAR","Scout","ATLAS"]).includes(agent)
      ||(answer!==null&&(typeof answer!=="string"||typeof stamp!=="string")))return reply({},400)
  const [row]=await sql`select agcol004.live_step(${id.lane},${id.runId}::bigint,${id.sha},${agent},${answer},${stamp}) as result`
  return row.result?reply(row.result):reply({},403)
 }catch{return reply({},409)}
})
