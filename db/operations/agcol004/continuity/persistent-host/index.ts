import postgres from "npm:postgres@3.4.7";
const bytes=(hex:string)=>Uint8Array.from(hex.match(/../g)??[],s=>parseInt(s,16));
const key=await crypto.subtle.importKey("raw",bytes("f53da4a632fd5d49a5b3e5ee9d01700d0991b5e94f9388f063fb87a39c2bed59"),"Ed25519",false,["verify"]);
const sql=postgres(Deno.env.get("SUPABASE_DB_URL")!,{prepare:false,max:1,connect_timeout:5});
Deno.serve(async req=>{
 if(req.method!=="POST") return new Response(null,{status:405});
 try {
  const sig=req.headers.get("x-host-proof")??"";
  if(!/^[a-f0-9]{128}$/.test(sig)) return new Response(null,{status:401});
  const body=await req.text();
  if(body.length>512 || !await crypto.subtle.verify("Ed25519",key,bytes(sig),new TextEncoder().encode(body))) return new Response(null,{status:403});
  const p=JSON.parse(body);
  if(p.aud!=="agcol004-canonical-probe-v1" || !Number.isSafeInteger(p.seq) || Math.abs(Date.now()-p.seq)>120000) return new Response(null,{status:403});
  const [row]=await sql`select agcol004.host_probe_tick(${p.seq}::bigint,${p.task??null}::uuid,${p.proof??null}::text) as reply`;
  return Response.json(row.reply,{headers:{"cache-control":"no-store"}});
 } catch {return new Response(null,{status:503});}
});