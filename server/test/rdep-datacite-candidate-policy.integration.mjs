import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';

const url=new URL(process.env.RDEP_POLICY_TEST_DATABASE_URL);
if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/rdep_source_kind_policy_test'
  ||url.search||url.hash||!['postgres:','postgresql:'].includes(url.protocol))throw Error('ISOLATED_POLICY_TARGET_REQUIRED');
const client=new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000,statement_timeout:10000});
await client.connect();
try{
  await client.query(`CREATE SCHEMA comind_pm;
    ALTER TABLE comind.cm_research_refs ADD COLUMN research_session_id uuid, ADD COLUMN source_link_id uuid;
    CREATE TABLE comind_pm.pm_research_sessions(id uuid PRIMARY KEY,project_id uuid,session_key text,actor text,status text,projection_status text);
    CREATE TABLE comind_pm.pm_links(id uuid PRIMARY KEY,project_id uuid,metadata jsonb);
    ALTER TABLE comind_pm.pm_research_sessions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE comind_pm.pm_links ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA comind_pm TO comind_research_operator;
    GRANT SELECT ON comind_pm.pm_research_sessions,comind_pm.pm_links TO comind_research_operator;
    CREATE POLICY rdep_session ON comind_pm.pm_research_sessions FOR SELECT TO comind_research_operator
      USING(project_id='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f'::uuid AND actor='RDEP-001');
    CREATE POLICY rdep_link ON comind_pm.pm_links FOR SELECT TO comind_research_operator
      USING(project_id='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f'::uuid AND metadata->>'producer'='RDEP-001');
    INSERT INTO comind_pm.pm_research_sessions VALUES
      ('11111111-1111-4111-8111-111111111111','ff0189b5-6733-4ef9-b6ed-e9729c3cd54f','RDEP-001-DATACITE-TOPIC','RDEP-001','complete','synced'),
      ('22222222-2222-4222-8222-222222222222','00000000-0000-4000-8000-000000000001','RDEP-001-FOREIGN','RDEP-001','complete','synced');
    INSERT INTO comind_pm.pm_links VALUES
      ('33333333-3333-4333-8333-333333333333','ff0189b5-6733-4ef9-b6ed-e9729c3cd54f','{"research_session":"RDEP-001-DATACITE-TOPIC","producer":"RDEP-001"}'),
      ('44444444-4444-4444-8444-444444444444','00000000-0000-4000-8000-000000000001','{"research_session":"RDEP-001-FOREIGN","producer":"RDEP-001"}');`);
  const migration=await readFile(new URL('../../db/migrations/20261201_007_rdep_001_datacite_candidate_read.sql',import.meta.url),'utf8');
  await client.query(migration);await client.query(migration);
  const mk=(provider,rights,session='11111111-1111-4111-8111-111111111111',link='33333333-3333-4333-8333-333333333333',auto=false)=>({
    provider,metadata_rights:'DataCite_deposited_metadata_CC0',linked_work_rights:rights,
    automatic_ingestion_allowed:auto});
  const insert=async(name,metadata,session='11111111-1111-4111-8111-111111111111',
      link='33333333-3333-4333-8333-333333333333',kind='paper')=>
    client.query(`INSERT INTO comind.cm_research_refs(title,url,document_identifier,publisher,source_kind,authority_level,lifecycle_status,metadata,research_session_id,source_link_id)
       VALUES($1,'https://doi.org/10.1000/synthetic','10.1000/'||$1,'Synthetic',$5,'unverified','candidate',$2::jsonb,$3,$4)`,
      [name,JSON.stringify(metadata),session,link,kind]);
  await insert('visible',mk('datacite','CC_BY_ND_4_0_displayed'));
  await insert('otherproject',mk('datacite','CC_BY_ND_4_0_displayed'),'22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444');
  await insert('unsafe',mk('datacite','full_text_unrestricted'));
  await insert('unbound',mk('datacite','unknown_no_fetch'),null,null);
  await insert('automatic',mk('datacite','unknown_no_fetch',undefined,undefined,true));
  await insert('wrongkind',mk('datacite','unknown_no_fetch'),undefined,undefined,false,'standard');
  const visible=async()=>{await client.query('SET ROLE comind_research_operator');
    try{return (await client.query("SELECT title FROM comind.cm_research_refs WHERE metadata->>'provider'='datacite' ORDER BY title")).rows.map(r=>r.title);}
    finally{await client.query('RESET ROLE');}};
  assert.deepEqual(await visible(),['visible']);
  await client.query("UPDATE comind_pm.pm_research_sessions SET status='open' WHERE id='11111111-1111-4111-8111-111111111111'");
  assert.deepEqual(await visible(),[]);
  await client.query("UPDATE comind_pm.pm_research_sessions SET status='complete' WHERE id='11111111-1111-4111-8111-111111111111'");
  const rollback=await readFile(new URL('../../db/migrations/rollback_20261201_007_rdep_001_datacite_candidate_read.sql',import.meta.url),'utf8');
  await client.query(rollback);assert.deepEqual(await visible(),[]);
  console.log(JSON.stringify({proof:'RDEP-001_DATACITE_CANDIDATE_READ_POLICY',candidateVisible:true,
    unsafeOrForeignHidden:5,incompleteSessionHidden:true,rollback:true,migrationReplay:true,externalRequests:0}));
}finally{await client.end();}
