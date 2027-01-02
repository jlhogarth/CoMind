import vm from 'node:vm';
import app from './isolated-auth.mjs';
import assert from 'node:assert/strict';
const origin='https://comind-foundry-auth-test.jlhogarth.workers.dev';
const request=(p)=>app.fetch(new Request(origin+p));
const js=await request('/check.js').text();
assert.equal(request('/other').status,404);
assert.equal(app.fetch(new Request('https://comind-review-648.jlhogarth.workers.dev/')).status,404);
assert(!js.includes('sbgfuanxiqepcoboxzcl'));
for (const mode of ['google','email','expired','missing','duplicate','fragment','denied','bad-token','mismatch']){
 const button={},status={},data=new Map(),calls=[];
 let next='';
 const ctx=vm.createContext({crypto,Uint8Array,TextEncoder,URLSearchParams,Date,btoa,AbortSignal,
 document:{querySelector:k=>k==='button'?button:status},sessionStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},
 location:{origin,assign:u=>next=u},history:{replaceState:(a,b,c)=>assert.equal(c,'/')},
 fetch:async(url,options)=>{calls.push(url);assert.equal(new URL(url).origin,'https://xqpbvkoidkpdgjwzlpxh.supabase.co');return {ok:mode!=='bad-token',json:async()=>url.includes('/token')?{access_token:'mock',user:{id:1}}:{id:mode==='mismatch'?2:1,email:'a@example.invalid',email_confirmed_at:'yes',identities:[{provider:mode==='email'?'email':'google'}]}}}});
 await vm.runInContext(js,ctx);await button.onclick();
 const q=new URL(next).searchParams;
 assert.equal(q.get('redirect_to'),origin+'/');assert.equal(q.get('code_challenge').length,43);
 if(mode==='expired')data.set('foundry-test.pkce',JSON.stringify({verifier:'a'.repeat(64),time:0}));
 if(mode==='missing')data.clear();
 ctx.location.search=mode==='duplicate'?'?code=x&code=y':mode==='denied'?'?error=denied':'?code=x';
 if(mode==='fragment')ctx.location.hash='#unexpected';
 await vm.runInContext(js,ctx);
 assert.equal(data.size,0);assert.equal(status.textContent.includes('identity verified'),mode==='google');
 assert.equal(calls.length,mode==='bad-token'?1:['google','email','mismatch'].includes(mode)?2:0);
 console.log('PASS',mode);
}
