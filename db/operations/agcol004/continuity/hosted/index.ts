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
  workflow_ref: repository + "/.github/workflows/agcol004-hosted.yml@" + ref,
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
    return { runId, attempt, sha, expires: exp };
  } catch {
    // Never expose the original JOSE error or token material to the caller.
    throw new Error("Unauthorized");
  }
}

const origin = 'https://sbgfuanxiqepcoboxzcl.supabase.co'
const base = origin+'/functions/v1/agcol004-receipts'
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
type Row={task:string,digest:string}
const name=(r:Row)=>'receipt_'+r.task.replaceAll('-','')
Deno.serve(async req=>{
  const url=new URL(req.url)
  if(req.headers.has('origin') || url.search || Deno.env.get('SUPABASE_URL')!==origin) return reply({},403)
  const route=url.pathname.replace(/^\/(?:functions\/v1\/)?agcol004-receipts/,'')
  let id
  try { id=await authenticate(req,base) } catch {return reply({},401)}
  try {
    const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if(!key) return reply({},503)
    const res=await fetch(origin+'/rest/v1/rpc/wf643_receipts',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{apikey:key,Authorization:'Bearer '+key,'content-type':'application/json'},
      body:JSON.stringify({rid:id.runId,attempt_no:id.attempt,revision:id.sha})
    })
    if(!res.ok) return reply({},503)
    const rows:Row[]=await res.json()
    if(!Array.isArray(rows)||rows.length!==17) return reply({},403)
    if(req.method==='GET'){
      const hit=rows.find(r=>route==='/test/'+r.task)
      return hit?reply(hit):reply({},404)
    }
    if(req.method!=='POST'||route!=='/mcp') return reply({},405)
    if(!req.headers.get('content-type')?.startsWith('application/json') || Number(req.headers.get('content-length')??99999)>8192) return reply({},400)
    const msg=await req.json()
    if(msg?.jsonrpc!=='2.0')return reply({},400)
    if(msg.method==='notifications/initialized'&&msg.id===undefined)return new Response(null,{status:202})
    const ok=(result:unknown)=>reply({jsonrpc:'2.0',id:msg.id,result})
    const err=(code:number,message:string)=>reply({jsonrpc:'2.0',id:msg.id??null,error:{code,message}})
    if(typeof msg.id!=='string'&&!Number.isInteger(msg.id))return err(-32600,'Invalid request')
    if(msg.method==='initialize')return ok({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'CoMind Test receipts',version:'1.0.0'}})
    if(msg.method==='ping')return ok({})
    if(msg.method==='tools/list')return ok({tools:rows.map(r=>({name:name(r),description:'Read the authorized Test operation result',inputSchema:{type:'object',properties:{},additionalProperties:false}}))})
    if(msg.method!=='tools/call')return err(-32601,'Unknown method')
    const args=msg.params?.arguments??{}
    const row=rows.find(r=>name(r)===msg.params?.name)
    if(!row||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length)return err(-32602,'Outside permitted scope')
    return ok({content:[{type:'text',text:JSON.stringify(row)}]})
  } catch {return reply({},400)}
})
