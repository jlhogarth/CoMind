// Run with CFR_ROOT pointing at the built #639 checkout.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {citext} from '@electric-sql/pglite/contrib/citext';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {pg_trgm} from '@electric-sql/pglite/contrib/pg_trgm';
import {vector} from '@electric-sql/pglite/vector';
import {createProtectedArchiveChat} from '../lib/chist-protected-runtime.mjs';
import {createArchiveChat} from '../lib/chist-archive-chat.mjs';

test('certified branch handoff through protected Test and CFR', {skip:!process.env.CFR_ROOT && 'requires built CFR_ROOT from #639'}, async t=>{
  const root = resolve(process.env.CFR_ROOT);
  process.env.DATABASE_URL='postgres://test@127.0.0.1:1/unused';
  const {registerConversationRoutes} = await import(pathToFileURL(resolve(root,'server/dist/routes/conversations.js')));
  const db = await PGlite.create({extensions:{citext,pgcrypto,pg_trgm,vector}});
  t.after(()=>db.close());
  const cfrSql = async file=>db.exec(await readFile(resolve(root,'db',file),'utf8'));
  const sql = async file=>db.exec(await readFile(new URL('../../db/'+file,import.meta.url),'utf8'));
  for (const name of ['01_extensions','02_schema_core','03_schema_graph_rag','04_schema_agents_tasks',
    '05_schema_decision_conflict','06_schema_manual_marketing_ticketing_glossary','07_schema_security_compliance_auth',
    '08_indexes_constraints','14_conversational_continuity']) await cfrSql('sql/v2/'+name+'.sql');
  const projectId='8ac9fab3-35df-48fb-b1df-95285fee9dc0',ownerId=randomUUID(),importId=randomUUID();
  const sha = v=>createHash('sha256').update(v).digest('hex');
  await db.exec(`alter table comind.cm_project add column project_code text;
    insert into comind.cm_org(name) values ('isolated');
    insert into comind.cm_project(project_id,project_code,title,slug,org_id) select '${projectId}','COMIND','Test','comind',org_id from comind.cm_org;`);
  await cfrSql('verification/cfr_project_dependencies.sql');
  for (const name of ['hold','intake','sweep']) await cfrSql('operations/cfr_project_'+name+'_test.sql');
  await db.exec(`create role comind_conversation_history_reader;
    create table comind.cm_agent_operations_operator(user_id uuid primary key);
    alter table comind.cm_conversation_history_baseline add column baseline_id uuid primary key default gen_random_uuid(),
      add column source_archive_id uuid, add column source_archive_sha256 text;
    alter table comind.cm_archive_import add column source_archive_id uuid, add column imported_conversation_count int;
    alter table comind.cm_archive_conversation_observation add column attachment_reference_count int;
    alter table comind.cm_archive_node_observation add column parent_source_node_id text, add column source_node_id text, add column raw_node_hash text;
    grant usage on schema comind to comind_conversation_history_reader;
    grant select on all tables in schema comind to comind_conversation_history_reader;
    insert into comind.cm_agent_operations_operator values ('${ownerId}');
    insert into comind.cm_archive_import values ('${importId}','PASS','${importId}',1);
    insert into comind.cm_conversation_history_baseline(import_id,source_kind,certified_at,source_archive_id,source_archive_sha256)
      values ('${importId}','native_openai_export',now(),'${importId}','${sha('archive')}');
    insert into comind.cm_archive_conversation_observation(import_id,source_conversation_id,topology_hash,raw_source_hash,raw_conversation)
      values ('${importId}','fixture','${sha('tree')}','${sha('raw')}','{"current_node":"left"}');
    insert into comind.cm_archive_node_observation(import_id,source_conversation_id,source_node_id,parent_source_node_id,source_message_id)
      values ('${importId}','fixture','root',null,'m0'),('${importId}','fixture','left','root','m1'),('${importId}','fixture','right','root','m2');`);
  const migration=await readFile(new URL('../../db/migrations/20261026_013_conversation_history_hybrid_rag.sql',import.meta.url),'utf8');
  await db.exec(migration.match(/CREATE OR REPLACE FUNCTION comind\.cm_archive_node_text\(p_raw_node jsonb\)[\s\S]+?\$\$;/)[0]);
  await sql('operations/chist_certified_history_console_test.sql');
  await db.exec(`insert into comind_chist_console_test.scope select true,'${ownerId}',baseline_id from comind.cm_conversation_history_baseline`);
  for (let i=0;i<2;i++) await sql('operations/chist_archive_chat_test.sql');
  const read = async tip=>(await db.query('select comind_chist_console_test.read_history($1,null,$2,$3) as h',[ownerId,'fixture',tip])).rows[0].h;
  const snapshot = async()=>sha(JSON.stringify(await Promise.all(['left','right'].map(read))));
  const rawDigest = async () => (await db.query(`select encode(sha256(convert_to(jsonb_build_array(
    (select jsonb_agg(to_jsonb(c) order by source_conversation_id) from comind.cm_archive_conversation_observation c),
    (select jsonb_agg(to_jsonb(n) order by source_node_id) from comind.cm_archive_node_observation n),
    (select jsonb_agg(to_jsonb(b) order by baseline_id) from comind.cm_conversation_history_baseline b)
  )::text,'UTF8')),'hex') as digest`)).rows[0].digest;
  const rawBefore = await rawDigest();
  const before = await snapshot();
  const ref = async tip=>{
    const h=await read(tip);
    return Object.fromEntries(['importId','conversationId','selectedBranch','topologyHash','sourceHash','archiveHash','certifiedAt'].map(k=>[k,h[k]]));
  };
  const left=await ref('left'),right=await ref('right');
  const origin='https://chist.test',other=randomUUID();
  const sessions=new Map([['first',{ownerId,projectId}],['fresh',{ownerId,projectId}],['other',{ownerId:other,projectId}]]);
  let grant={ownerId,projectId,enabled:true,environment:'test',expiresAt:Date.now()+600000};
  const start=()=>createArchiveChat({origin,registerConversationRoutes,transaction:fn=>db.transaction(fn),
    authenticate:async req=>sessions.get(req.headers.authorization),lookup:async()=>grant});
  let app=start();
  t.after(()=>app.close());
  const send=async (source,extra={},session='first')=>app.inject({url:'/api/chist/chat',method:'POST',
    payload:{source,...extra},headers:{origin,authorization:session}});
  const count=async()=>(await db.query('select count(*)::int n from comind.cm_conversation')).rows[0].n;
  // Inject a failure after creating the live row, before the binding can commit.
  await db.exec('alter table comind_chist_console_test.chat_branch add constraint rollback_probe check(false)');
  assert.equal((await send(left)).statusCode,503);
  assert.equal(await count(),0);
  await db.exec('alter table comind_chist_console_test.chat_branch drop constraint rollback_probe');
  assert.equal((await send(left,{},'other')).statusCode,404);
  assert.equal((await send(left,{projectId})).statusCode,400);
  for (const source of [{...left,selectedBranch:'root'},{...left,topologyHash:sha('stale')},{...left,importId:randomUUID()}])
    assert.equal((await send(source)).statusCode,404);
  assert.equal(await count(),0);
  const dropped=await send(left);
  assert.equal(dropped.statusCode,200,dropped.body);
  // Discard the committed response. Retry without any returned ID.
  const [a,b]=await Promise.all([send(left),send(left)]);
  const cid=a.json().conversationId;
  assert.ok(cid);
  assert.equal(b.json().conversationId,cid);
  assert.equal(await count(),1);
  const alt=(await send(right)).json();
  assert.notEqual(alt.conversationId,cid);
  assert.deepEqual(alt.source,right);
  const turn={conversationId:cid,content:'  exact Ω\n🧭  ',turnKey:sha('local fixture turn')};
  assert.equal((await send(right,turn)).statusCode,404);
  const ack=await send(left,turn);
  assert.equal(ack.statusCode,200,ack.body);
  assert.deepEqual((await send(left,turn)).json(),ack.json());
  assert.equal((await send(left,{...turn,content:'changed'})).statusCode,409);
  grant.enabled=false;
  assert.equal((await send(left)).statusCode,404);
  assert.equal((await send(left,turn)).statusCode,404);
  grant.enabled=true;
  await assert.rejects(db.exec("update comind_chist_console_test.chat_branch set source_ref='{}'"),/immutable/);
  await db.exec('delete from comind_chist_console_test.scope');
  assert.equal((await send(left)).statusCode,404);
  await db.query('insert into comind_chist_console_test.scope select true,$1,baseline_id from comind.cm_conversation_history_baseline',[ownerId]);
  sessions.set('wrongProject',{ownerId,projectId:other});
  assert.equal((await send(left,{},'wrongProject')).statusCode,404);
  await db.exec("update comind.cm_archive_import set status='WARN'");
  assert.equal((await send(left)).statusCode,404);
  await db.exec("update comind.cm_archive_import set status='PASS'");
  await app.close();
  app=start();
  const reopened=(await send(left,{},'fresh')).json();
  assert.equal(reopened.conversationId,cid);
  assert.deepEqual(reopened.source,left);
  assert.deepEqual(reopened.messages.map(x=>x.content),[turn.content]);
  assert.deepEqual((await send(right)).json().messages,[]);
  const {rows:receipts}=await db.query(`select m.content,e.content_delta,h.version_record->>'content' held,
    h.digest=sha256(convert_to(h.version_record::text,'UTF8')) as verified,eh.event_id=e.capture_event_id as event_held
    from comind.cm_message m join comind.cm_conversation_capture_event e using(conv_id,msg_id)
    join comind.cm_cfr_project_hold h on h.kind='message' and h.source_key=m.msg_id::text
    join comind.cm_cfr_project_hold eh on eh.kind='event' and eh.event_id=e.capture_event_id
    where m.conv_id=$1 and e.event_type='user_message_observed'`,[cid]);
  assert.deepEqual(receipts,[{content:turn.content,content_delta:turn.content,held:turn.content,verified:true,event_held:true}]);
  assert.equal(await snapshot(),before);
  assert.equal(await count(),2);
  assert.equal(await rawDigest(),rawBefore);
  assert.equal((await app.inject({url:'/api/conversations'})).statusCode,404);
  const login = 'comind_chist_chat_test_login';
  const hostedAdapter = createProtectedArchiveChat({
    env: {
      CHIST_CHAT_TEST: 'enabled', CHIST_CHAT_TEST_ORIGIN: origin,
      CHIST_CHAT_TEST_OWNER_ID: ownerId, CHIST_CHAT_TEST_SUPABASE_KEY: 'sb_publishable_fixture',
      CHIST_CHAT_TEST_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(),
      CHIST_CHAT_TEST_DATABASE_CA: '-----BEGIN CERTIFICATE-----',
      CHIST_CHAT_TEST_DATABASE_URL: `postgresql://${login}:fixture@db.sbgfuanxiqepcoboxzcl.supabase.co:5432/postgres`,
    },
    registerConversationRoutes,
    fetchUser: async (_url,{headers}) => Response.json({
      id: headers.authorization === 'Bearer owner' ? ownerId : other,
    }),
    makePool: () => ({
      connect: async () => ({
        // PGlite supplies real transactions for the local fixture. The production
        // connection identity is covered separately by the guarded pool tests.
        query: (statement, args) => statement.includes('FROM pg_catalog.pg_roles')
          ? { rows: [{ current_role: login, rolname: login, rolcanlogin: true, privileged: false, has_memberships: false }] }
          : db.query(statement, args),
        release() {},
      }),
      async end() {},
    }),
  });
  t.after(() => hostedAdapter.close());
  const throughRuntime = (token,payload) => hostedAdapter.inject({
    method:'POST',url:'/api/chist/chat',headers:{origin,authorization:`Bearer ${token}`},payload,
  });
  assert.equal((await throughRuntime('wrong', {source:left})).statusCode,404);
  const runtimeTurn = {...turn,turnKey:sha('protected runtime fixture'),content:'Protected Test fixture'};
  const stored = await throughRuntime('owner', {source:left,...runtimeTurn});
  assert.equal(stored.statusCode,200);
  const runtimeReplay = await throughRuntime('owner', {source:left,...runtimeTurn});
  assert.deepEqual(runtimeReplay.json(),stored.json());
  const runtimeReopen = await throughRuntime('owner', {source:left});
  assert.equal(runtimeReopen.json().conversationId,cid);
  assert.equal(runtimeReopen.json().messages.filter(message=>message.content===runtimeTurn.content).length,1);
  const heldRuntimeTurn = await db.query(`select count(*)::int n from comind.cm_cfr_project_hold
    where kind='message' and source_key=$1`,[
      runtimeReopen.json().messages.find(message=>message.content===runtimeTurn.content).msg_id,
    ]);
  assert.equal(heldRuntimeTurn.rows[0].n,1);
  assert.equal(await rawDigest(),rawBefore);

  if (process.env.CHIST_UI_FIXTURE === '1') {
    const {chromium} = await import('playwright');
    const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    try {
      for (const session of ['first','fresh']) {
        const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
        page.setDefaultTimeout(20000);
        // Browser ingress and identity are synthetic. CHIST, CFR and the handoff execute locally.
        await page.route('**/*',async route=>{
          const request=route.request(),url=new URL(request.url());
          if (url.origin!=='http://127.0.0.1:3128') return route.abort();
          if (url.pathname==='/api/chist/chat') {
            const result=await app.inject({method:'POST',url:url.pathname,headers:{origin,
              authorization:request.headers().authorization?.replace(/^Bearer /,'')},payload:request.postDataJSON()});
            return route.fulfill({status:result.statusCode,contentType:'application/json',body:result.body});
          }
          if (url.pathname==='/api/chist/history') {
            const intent=request.postDataJSON();
            const json='search' in intent ? {matches:[{conversationId:'fixture',title:'Branch fixture'}],conversationCount:1} :
              {...await read(intent.branch??'left'),title:'Branch fixture'};
            return route.fulfill({json});
          }
          return route.continue();
        });
        await page.addInitScript(({ownerId,session})=>localStorage.setItem('sb-sbgfuanxiqepcoboxzcl-auth-token',
          JSON.stringify({access_token:session,refresh_token:'synthetic',token_type:'bearer',
            expires_at:Math.floor(Date.now()/1000)+3600,user:{id:ownerId}})),{ownerId,session});
        await page.goto('http://127.0.0.1:3128/conversations/history');
        await page.getByRole('button',{name:'Search history'}).click();
        await page.getByRole('button',{name:'Branch fixture'}).click();
        await page.getByRole('button',{name:'Open or reopen in CoMind Chat'}).click();
        const chat=page.getByRole('region',{name:'CoMind Chat'});
        await chat.getByText(turn.content.trim(),{exact:true}).waitFor();
        if (session==='first') {
          await chat.getByLabel('New Test turn').fill('Mobile fixture turn');
          await chat.getByRole('button',{name:'Save turn'}).click();
        }
        await chat.getByText('Mobile fixture turn',{exact:true}).waitFor();
        await page.close();
      }
    } finally {await browser.close();}
  }
});
