import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url=new URL(process.env.RDEP_POLICY_TEST_DATABASE_URL);
if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/rdep_source_kind_policy_test'
    ||url.search||url.hash||!['postgres:','postgresql:'].includes(url.protocol))throw new Error('ISOLATED_POLICY_TARGET_REQUIRED');
const client=new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000,statement_timeout:10000});
await client.connect();
try {
  await client.query(`CREATE SCHEMA comind;
    CREATE ROLE comind_research_operator NOLOGIN NOINHERIT;
    CREATE TABLE comind.cm_research_refs(ref_id uuid DEFAULT gen_random_uuid(),title text,url text,
      document_identifier text,publisher text,source_kind text,authority_level text,lifecycle_status text,metadata jsonb);
    ALTER TABLE comind.cm_research_refs ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA comind TO comind_research_operator;
    GRANT SELECT ON comind.cm_research_refs TO comind_research_operator;
    GRANT INSERT(title,url,document_identifier,publisher,source_kind,authority_level,lifecycle_status,metadata)
      ON comind.cm_research_refs TO comind_research_operator;
    CREATE POLICY rdep_001_ref_read ON comind.cm_research_refs FOR SELECT TO comind_research_operator
      USING(metadata->>'provider'='crossref' AND metadata->>'rights'='unknown_metadata_only');
    CREATE POLICY rdep_001_ref_insert ON comind.cm_research_refs FOR INSERT TO comind_research_operator
      WITH CHECK(metadata->>'provider'='crossref' AND metadata->>'rights'='unknown_metadata_only'
        AND source_kind='paper' AND authority_level='unverified' AND lifecycle_status='candidate');`);
  const migration=await readFile(new URL('../../db/migrations/20261130_005_rdep_001_verified_source_kind.sql',import.meta.url),'utf8');
  await client.query(migration); await client.query(migration);
  await client.query(await readFile(new URL('../../db/migrations/verify_20261130_005_rdep_001_verified_source_kind.sql',import.meta.url),'utf8'));
  await client.query('SET ROLE comind_research_operator');
  const insert=async(kind,type,authority='unverified',rights='unknown_metadata_only',provider='crossref')=>client.query(
    `INSERT INTO comind.cm_research_refs(title,url,document_identifier,publisher,source_kind,authority_level,lifecycle_status,metadata)
     VALUES('Synthetic policy fixture','https://doi.org/10.1000/synthetic-policy','10.1000/synthetic-policy','Synthetic fixture',$1,$2,'candidate',$3::jsonb)`,
    [kind,authority,JSON.stringify({provider,rights,provider_type:type})]);
  await insert('standard','standard'); await insert('paper','journal-article');
  for(const args of [['standard','journal-article'],['paper','standard'],['standard','standard','official_standard'],
    ['standard','standard','unverified','full_text'],['standard','standard','unverified','unknown_metadata_only','foreign']]) {
    await assert.rejects(insert(...args),error=>error.code==='42501');
  }
  const rows=(await client.query('SELECT source_kind,authority_level,metadata FROM comind.cm_research_refs')).rows;
  assert.equal(rows.length,2);
  assert.ok(rows.every(r=>r.authority_level==='unverified'&&r.metadata.rights==='unknown_metadata_only'));
  console.log(JSON.stringify({proof:'RDEP-001_SOURCE_KIND_POLICY',allowed:2,rejected:5,migrationReplay:true,
    authorityUnverified:true,metadataOnly:true,scope:'isolated_postgres'}));
} finally { await client.end(); }
