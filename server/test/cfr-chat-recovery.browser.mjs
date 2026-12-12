import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';

process.env.DATABASE_URL='postgres://test:test@127.0.0.1:1/comind_ci';
process.env.ASSISTANT_PROVIDER='disabled';
const {buildApp}=await import('../dist/app.js');
const db = await PGlite.create({extensions:{citext,pgcrypto,pg_trgm,vector}});
for (const name of [
  '01_extensions.sql','02_schema_core.sql','03_schema_graph_rag.sql','04_schema_agents_tasks.sql',
  '05_schema_decision_conflict.sql','06_schema_manual_marketing_ticketing_glossary.sql',
  '07_schema_security_compliance_auth.sql','08_indexes_constraints.sql','14_conversational_continuity.sql'
]) await db.exec(await readFile(new URL('../../db/sql/v2/'+name,import.meta.url),'utf8'));
// Use the same project identity checked by the Test retention operations.
await db.exec(`
  alter table comind.cm_project add column project_code text;
  insert into comind.cm_org(name) values ('CFR');
  insert into comind.cm_project(project_id, project_code, title, slug, org_id)
  select '8ac9fab3-35df-48fb-b1df-95285fee9dc0','COMIND','CoMind','comind',org_id
  from comind.cm_org;
`);
for (const file of [
  'verification/cfr_project_dependencies.sql',
  'operations/cfr_project_hold_test.sql',
  'operations/cfr_project_intake_test.sql',
  'operations/cfr_project_sweep_test.sql'
]) {
  await db.exec(await readFile(new URL('../../db/' + file, import.meta.url), 'utf8'));
}
let calls=0;
const gate=Promise.withResolvers();
const started=Promise.withResolvers();
const allowRead=Promise.withResolvers();
const provider={name:'cfr_fixture',async generateResponse(_,obs){
  const attempt=++calls;
  await obs.onTextDelta({delta:'hidden draft', stage:'draft'});
  await obs.onTextDelta({delta:'Saved Ω ',stage:'direct'});
  if (attempt===1) {
    started.resolve();
    await gate.promise;
  }
  if (attempt===2) throw new Error('simulated disconnect');
  await obs.onTextDelta({delta:'reply',stage:'direct'});
  return {content:'Saved Ω reply'};
}};
const app=await buildApp({query:(sql,params)=>db.query(sql,params),assistantProvider:provider,
 checkpointingEnabled:false, closePool:async()=>{}});
const url=await app.listen({host:'127.0.0.1',port:0});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium'});
try {
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.setDefaultTimeout(20000);
 page.on('pageerror',e=>console.error('browser error',e.message));
 await page.goto(url+'/chat');
 await page.fill('#conversationTitle','CFR private fixture');
 await page.click('#createConversation');
 await page.waitForFunction(()=>!document.querySelector('#sendMessage').disabled);
 const ask=async text=>{await page.fill('#messageText',text);await page.click('#sendMessage')};
 const input='  exact Ω\n🧭  ';
 // Drop the browser connection after the server commits its first delta.
 // Delay the next saved-state check to expose premature composer unlocks.
 let disconnected = false;
 let firstResponse;
 await page.route('**/saved-turn', async route => {
   if (disconnected) await allowRead.promise;
   await route.continue();
 });
 await page.route('**/assistant-response', async route => {
   firstResponse = route.fetch().catch(() => null);
   await started.promise;
   disconnected = true;
   await route.abort('failed');
 }, {times:1});
 await ask(input);
 await page.waitForFunction(() => document.querySelector('#status').textContent.includes('without resending'));
 assert.equal(await page.isDisabled('#messageText'), true);
 assert.equal(await page.isDisabled('#sendMessage'), true);
 const originalKey = await page.evaluate(() => sessionStorage.getItem('cfr-turn:' + sessionStorage.getItem('cfr-selected')));
 assert.ok(originalKey);
 allowRead.resolve();
 await page.waitForFunction(()=>document.querySelector('#partialText').textContent==='Saved Ω ');
 const key=await page.evaluate(()=>sessionStorage.getItem('cfr-turn:'+sessionStorage.getItem('cfr-selected')));
 assert.equal(key, originalKey);
 assert.equal(await page.isDisabled('#sendMessage'), true);
 console.log('PASS lost response connection keeps the composer locked and preserves the recovery key');
 const cid=await page.evaluate(()=>sessionStorage.getItem('cfr-selected'));
 const api='/api/conversations/'+cid;
 const headers={'x-cfr-turn':key};
 const get=(path,head)=>app.inject({method:'GET',url:path+'/saved-turn',headers:head});
 const active=(await get(api,headers)).json();
 assert.equal(active.status,'active');
 assert.equal(active.text,'Saved Ω ');
 assert.equal((await get(api,{})).statusCode,404);
 assert.equal((await get(api,{'x-cfr-turn':'0'.repeat(64)})).statusCode,404);
 assert.equal((await get('/api/conversations/'+randomUUID(),headers)).statusCode,404);
 const post=content=>app.inject({method:'POST',url:api+'/messages',headers,payload:{role:'user',content}});
 assert.equal((await post(input)).json().msg_id,active.user_id);
 assert.equal((await post(input+'x')).statusCode,409);
 await page.reload();
 await page.waitForFunction(()=>document.querySelector('#partialText').textContent==='Saved Ω ');
 assert.equal((await get(api,headers)).json().generation_id,active.generation_id);
 gate.resolve();
 await firstResponse;
 await page.waitForSelector('.message.assistant');
 await page.waitForFunction(() => !document.querySelector('#sendMessage').disabled);
 assert.equal(await page.locator('.message.user .content').textContent(),input);
 assert.equal(await page.locator('.message.assistant .content').textContent(),'Saved Ω reply');
 assert.equal(calls,1);
 assert.equal((await get(api,headers)).json().status,'completed');
 console.log('PASS reload during generation, exact input, one provider call, no draft leakage');
 await ask('Second turn');
 await page.waitForSelector('#regenerate:visible');
 await page.reload();
 await page.waitForSelector('#regenerate:visible');
 assert.equal(await page.locator('#partialText').textContent(),'Saved Ω ');
 assert.equal(calls,2);
 assert.equal((await app.inject({method:'POST',url:api+'/assistant-response',headers:{'x-cfr-user':active.user_id}})).statusCode,409);
 await page.click('#regenerate');
 await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length===2);
 await page.reload();
 await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length===2);
 assert.equal(calls,3);
 const query=async sql=>(await db.query(sql,[cid])).rows;
 const generations=await query('select status from comind.cm_assistant_generation where conv_id=$1 order by claimed_at');
 assert.deepEqual(generations.map(r=>r.status),['completed','interrupted','completed']);
 const rows=await query('select sequence_no,event_type from comind.cm_conversation_capture_event where conv_id=$1 order by sequence_no');
 assert.ok(rows.every((r,i)=>Number(r.sequence_no)===i+1));
 assert.equal(rows.filter(r=>r.event_type==='user_message_observed').length,2);
 assert.equal(rows.filter(r=>r.event_type==='assistant_generation_completed').length,2);
 assert.equal((await query('select * from comind.cm_message where conv_id=$1')).length,4);
 console.log('PASS provider interruption, reload, explicit new generation, two replies,',rows.length,'contiguous events');
 // Lose the acknowledgement after the real server has committed the input.
 await page.route('**/messages', async route=>{
   const response=await route.fetch();
   assert.equal(response.status(),201);
   await route.abort('failed');
 },{times:1});
 await ask('Lost acknowledgement');
 await page.waitForSelector('#regenerate:visible');
 assert.equal(await page.locator('.message.user .content').last().textContent(),'Lost acknowledgement');
 assert.equal(await page.inputValue('#messageText'),'');
 assert.equal(calls,3);
 await page.reload();
 await page.waitForSelector('#regenerate:visible');
 assert.equal(calls,3);
 await page.click('#regenerate');
 await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length===3);
 assert.equal(calls,4);
 assert.equal((await query("select * from comind.cm_message where conv_id=$1 and role='user'")).length,3);
 console.log('PASS dropped input acknowledgement, reload, no auto-send, single explicit reply');

 // Independently read the retained rows after the normal browser flow.
 const sweep = async () => (await db.query('select comind.cm_cfr_sweep_live() as added')).rows[0].added;
 assert.ok(await sweep() >= 0);
 assert.equal(await sweep(), 0);
 const retained = await query(`
   select h.version_record->>'role' as role, h.version_record->>'content' as content
   from comind.cm_cfr_project_hold h
   join comind.cm_message m on m.msg_id::text=h.source_key and m.conv_id=h.conv_id
   join comind.cm_conversation c on c.conv_id=m.conv_id
   join comind.cm_project p on p.project_id=c.project_id and p.org_id=c.org_id
   where h.kind='message' and h.conv_id=$1 and p.project_code='COMIND' and c.source='live'
     and h.digest=sha256(convert_to(h.version_record::text,'UTF8'))
     and h.version_record @> to_jsonb(m)
   order by m.created_at, m.msg_id`);
 assert.deepEqual(retained, [input, 'Second turn', 'Lost acknowledgement'].flatMap(content => [
   {role:'user', content}, {role:'assistant', content:'Saved Ω reply'}
 ]));
 const events = await query(`
   select e.sequence_no, e.event_type, count(h.event_id)::int as copies
   from comind.cm_conversation_capture_event e
   left join comind.cm_cfr_project_hold h on h.event_id=e.capture_event_id
     and h.conv_id=e.conv_id and h.kind='event'
   where e.conv_id=$1 group by e.sequence_no, e.event_type order by e.sequence_no`);
 assert.ok(events.length > rows.length);
 assert.ok(events.every((e,i) => e.copies === 1 && Number(e.sequence_no) === i + 1));
 assert.equal(events.filter(e => e.event_type === 'assistant_generation_interrupted').length, 1);
 assert.equal(events.filter(e => e.event_type === 'assistant_generation_completed').length, 3);
 console.log('PASS CoMind project retention, six exact messages, one hold per event, repeat sweep added zero');
} finally {
 allowRead.resolve();
 started.resolve();
 gate.resolve();
 await browser.close();
 await app.close();
 await db.close();
}
