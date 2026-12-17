import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url=new URL(process.env.RDEP_POLICY_TEST_DATABASE_URL);
if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/rdep_source_kind_policy_test'
    ||url.search||url.hash||!['postgres:','postgresql:'].includes(url.protocol))throw new Error('ISOLATED_POLICY_TARGET_REQUIRED');
const client=new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000,statement_timeout:10000});
await client.connect();
try {
  await client.query(`CREATE SCHEMA IF NOT EXISTS comind;
    -- The preceding source-kind policy test owns the isolated role.
    CREATE TABLE comind.cm_research_providers(id text PRIMARY KEY,mode text,authorization_state text,
      incremental_cost_usd numeric,paid_fallback boolean,free_entitlement_verified boolean,
      verified_at timestamptz,review_due_at timestamptz);
    ALTER TABLE comind.cm_research_providers ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA comind TO comind_research_operator;
    GRANT SELECT ON comind.cm_research_providers TO comind_research_operator;
    CREATE POLICY rdep_001_provider_read ON comind.cm_research_providers FOR SELECT
      TO comind_research_operator USING(id='crossref');
    INSERT INTO comind.cm_research_providers VALUES
      ('crossref','FREE_ONLY','active',0,false,true,now()-interval '1 day',now()+interval '1 day'),
      ('datacite','DISABLED','suspended',0,false,true,now()-interval '1 day',now()+interval '1 day');`);
  const migration=await readFile(new URL('../../db/migrations/20261201_006_rdep_001_datacite_conditional_visibility.sql',import.meta.url),'utf8');
  await client.query(migration);await client.query(migration);
  const visible=async()=>{await client.query('SET ROLE comind_research_operator');
    try{return (await client.query('SELECT id FROM comind.cm_research_providers ORDER BY id')).rows.map(r=>r.id);}
    finally{await client.query('RESET ROLE');}};
  assert.deepEqual(await visible(),['crossref']);
  await client.query("UPDATE comind.cm_research_providers SET mode='FREE_ONLY',authorization_state='active' WHERE id='datacite'");
  assert.deepEqual(await visible(),['crossref','datacite']);
  for(const change of ["incremental_cost_usd=0.01","paid_fallback=true","free_entitlement_verified=false",
    "review_due_at=now()-interval '1 minute'","authorization_state='suspended'"]){
    await client.query("UPDATE comind.cm_research_providers SET mode='FREE_ONLY',authorization_state='active',incremental_cost_usd=0,paid_fallback=false,free_entitlement_verified=true,review_due_at=now()+interval '1 day' WHERE id='datacite'");
    await client.query('UPDATE comind.cm_research_providers SET '+change+' WHERE id=\'datacite\'');
    assert.deepEqual(await visible(),['crossref']);
  }
  const rollback=await readFile(new URL('../../db/migrations/rollback_20261201_006_rdep_001_datacite_conditional_visibility.sql',import.meta.url),'utf8');
  await client.query(rollback);
  assert.deepEqual(await visible(),['crossref']);
  assert.deepEqual((await client.query("SELECT mode,authorization_state FROM comind.cm_research_providers WHERE id='datacite'")).rows,
    [{mode:'DISABLED',authorization_state:'suspended'}]);
  console.log(JSON.stringify({proof:'RDEP-001_DATACITE_CONDITIONAL_VISIBILITY',disabledHidden:true,
    activeFreeOnlyVisible:true,unsafeStatesHidden:5,rollback:true,migrationReplay:true,
    scope:'isolated_postgres',externalRequests:0}));
} finally {await client.end();}
