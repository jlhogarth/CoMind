import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {nativeRecallResolver} from '../lib/native-history-provider.mjs';

process.env.DATABASE_URL = 'postgres://localhost/isolated';
process.env.ASSISTANT_PROVIDER = 'disabled';
process.env.ASSISTANT_QUALITY_GATE = 'disabled';
const {buildApp} = await import('../dist/app.js');
const digest = s => createHash('sha256').update(s).digest('hex');

test('native history via assistant-response checks provenance before persistence and authorizes replay', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  // Minimal isolated conversation schema. Capture events stay in this database.
  await db.exec(`
    CREATE SCHEMA comind;
    CREATE TABLE comind.cm_conversation(conv_id uuid PRIMARY KEY, project_id uuid);
    CREATE TABLE comind.cm_message(msg_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      conv_id uuid, role text, content text, meta jsonb, created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE comind.cm_assistant_generation(generation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      claim_token uuid DEFAULT gen_random_uuid(), conv_id uuid, user_msg_id uuid, provider text, metadata jsonb,
      status text DEFAULT 'active', assistant_msg_id uuid, completed_at timestamptz, last_activity_at timestamptz);
    CREATE TABLE comind.events(id uuid DEFAULT gen_random_uuid(), kind text);
    CREATE FUNCTION comind.cm_record_conversation_capture_event(p_conv_id uuid, p_event_type text, p_role text,
      p_content_delta text DEFAULT NULL, p_msg_id uuid DEFAULT NULL, p_generation_id uuid DEFAULT NULL,
      p_source_system text DEFAULT NULL, p_source_event_ref text DEFAULT NULL, p_raw_payload jsonb DEFAULT NULL)
      RETURNS uuid LANGUAGE SQL AS $$ INSERT INTO comind.events(kind) VALUES (p_event_type) RETURNING id $$;
  `);
  const conversationId = randomUUID(), ownerId = randomUUID(), projectId = randomUUID();
  await db.query('INSERT INTO comind.cm_conversation VALUES ($1,$2)',[conversationId,projectId]);
  await db.query("INSERT INTO comind.cm_message(conv_id,role,content) VALUES ($1,'user','/recall')",[conversationId]);
  const proof = process.env.NATIVE_PAIR_FILE ?
    JSON.parse(await readFile(process.env.NATIVE_PAIR_FILE,'utf8')) : null;
  const item = proof ? proof.recallFailure.transcripts.seed.find(i=>i.id===proof.proof.sourceItem) :
    {id:'source',role:'user',type:'message',content:[{type:'input_text',text:'Synthetic decision '+randomUUID()}]};
  const sourceSha256 = digest(JSON.stringify(item.content));
  if (proof) {
    assert.equal(sourceSha256, '3474df374fa9dd9b8defc194ab597f12777e76b588c7295d10bdbc6610eab10d');
    assert.equal(proof.seed.id, proof.proof.sourceSession);
    assert.equal(proof.seed.receipt.userItem, item.id);
    assert.equal(proof.cleanup.sessionsAbsent, 2);
  }
  const row = {conversationId, ownerId, projectId, environment:'test', enabled:true,
    historyStoreId:proof?.history ?? 'histstore_fixture',memoryStoreId:proof?.memory ?? 'memstore_fixture',
    sessionId:proof?.seed.id ?? 'sess_fixture', itemId:item.id, expiresAt:Date.now()+60000,
    sourceSha256, textSha256:digest(item.content[0].text)};
  let reads = 0;
  const resolveScopedAssistant = nativeRecallResolver({
    authenticate:async req => req.headers.authorization === 'Bearer fixture' ? {ownerId,projectId} : null,
    lookup:async () => row,
    read:async (context,path) => {
      assert.deepEqual(context,{ownerId,projectId});
      reads++;
      if(path === '/history_stores/'+row.historyStoreId+'/sessions') return {data:[{id:row.sessionId}],has_more:false};
      assert.equal(path,'/sessions/'+row.sessionId+'/items');
      return {data:[item],has_more:false};
    },
  });
  const app = await buildApp({query:(sql,args)=>db.query(sql,args), closePool:async()=>{},
    assistantProvider:null,resolveScopedAssistant,checkpointingEnabled:false});
  t.after(()=>app.close());
  const send = (authorization='Bearer fixture') => app.inject({method:'POST',
    url:'/api/conversations/'+conversationId+'/assistant-response',headers:{authorization}});
  assert.equal((await send('Bearer forged')).statusCode,404);
  for (const [key,value] of Object.entries({ownerId:randomUUID(),projectId:randomUUID(),
    conversationId:randomUUID(),expiresAt:0,environment:'production',enabled:false})) {
    const saved=row[key];
    row[key]=value;
    assert.equal((await send()).statusCode,404);
    row[key]=saved;
  }
  assert.equal(reads,0);
  const first=await send();
  assert.equal(first.statusCode,201);
  assert.equal(digest(first.json().content),row.textSha256);
  assert.equal(first.json().meta.native_history.sha256,sourceSha256);
  assert.equal((await send('Bearer forged')).statusCode,404);
  const replay=await send();
  assert.equal(replay.statusCode,200);
  assert.equal(replay.json().msg_id,first.json().msg_id);
  assert.equal(reads,2);
  assert.equal((await db.query("SELECT * FROM comind.events WHERE kind='assistant_generation_completed'")).rows.length,1);
  await db.exec("UPDATE comind.cm_message SET content='changed' WHERE role='assistant'");
  assert.equal((await send()).statusCode,404);
  row.sourceSha256='0'.repeat(64);
  const provider=await resolveScopedAssistant({headers:{authorization:'Bearer fixture'}},conversationId,projectId);
  await assert.rejects(provider.generateResponse({conversationId,messages:[{role:'user',content:'/recall'}]}),/Unverified/);
  if (proof) t.diagnostic('Verified original Test artifact through the conversation route');
});
