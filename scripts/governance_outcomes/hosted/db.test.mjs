import {PGlite} from '../../../server/node_modules/@electric-sql/pglite/dist/index.js';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const sql = name => readFile(new URL('../../../db/operations/'+name+'.sql',import.meta.url),'utf8');
const db = new PGlite();
try {
 await db.exec('create role anon; create role authenticated; create role service_role;');
 for (let n=0;n<2;n++) await db.exec(await sql('gov646_foundry_test'));
 await db.exec(await sql('verify_gov646_foundry_test'));
 await db.exec(`insert into outcomes_646.enrollment(run_id,attempt,merge_sha,head_sha,targets,expires_at,enabled)
 values('1','1',repeat('a',40),repeat('b',40),array['a','b','c'],now()+interval '1 hour',true);
 insert into outcomes_646.journal(run_id) values('1');
 set role outcomes_646_worker;`);
 assert.equal((await db.query("select * from outcomes_646.journal for update")).rows.length,1);
 await db.exec("update outcomes_646.journal set version=1; insert into outcomes_646.evidence(run_id,version,event,details) values('1',1,'test','{}');");
 await assert.rejects(db.exec("update outcomes_646.enrollment set enabled=false"));
 await assert.rejects(db.exec("delete from outcomes_646.evidence"));
 await db.exec("reset role; update outcomes_646.enrollment set enabled=false; set role outcomes_646_worker");
 assert.equal((await db.query("select * from outcomes_646.journal")).rows.length,0);
 await assert.rejects(db.exec("insert into outcomes_646.evidence(run_id,version,event,details) values('1',2,'test','{}')"));
 console.log("PASS double install, active lease, role isolation, append-only and grant revocation");
} finally {await db.close();}
