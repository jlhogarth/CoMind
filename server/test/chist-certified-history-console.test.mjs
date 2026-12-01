import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const reader = "comind_conversation_history_reader";
const login = "comind_chist_console_test_login";
const baseline = "33333333-3333-4333-8333-333333333333";
const archiveImport = "44444444-4444-4444-8444-444444444444";
const otherImport = "55555555-5555-4555-8555-555555555555";

test("CHIST Console confines the dedicated projection to its certified owner and retains branch ancestry", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE ROLE ${reader};
      CREATE SCHEMA auth;
      CREATE SCHEMA comind;
      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      CREATE TABLE comind.cm_agent_operations_operator (user_id uuid PRIMARY KEY REFERENCES auth.users(id));
      CREATE TABLE comind.cm_conversation_history_baseline (
        baseline_id uuid PRIMARY KEY, import_id uuid, source_archive_id uuid,
        certified_at timestamptz, source_kind text, source_archive_sha256 text
      );
      CREATE TABLE comind.cm_archive_import (
        import_id uuid PRIMARY KEY, source_archive_id uuid, imported_conversation_count integer, status text
      );
      CREATE TABLE comind.cm_archive_conversation_observation (
        import_id uuid, source_conversation_id text, title text, updated_at timestamptz, message_count integer,
        attachment_reference_count integer, topology_hash text, raw_source_hash text, raw_conversation jsonb
      );
      CREATE TABLE comind.cm_archive_node_observation (
        import_id uuid, source_conversation_id text, source_node_id text, parent_source_node_id text,
        source_message_id text, role text, created_at timestamptz, raw_node_hash text, raw_node jsonb
      );
      GRANT USAGE ON SCHEMA comind TO ${reader};
      GRANT SELECT ON ALL TABLES IN SCHEMA comind TO ${reader};
      INSERT INTO auth.users VALUES ('${owner}'),('${other}');
      INSERT INTO comind.cm_agent_operations_operator VALUES ('${owner}');
      INSERT INTO comind.cm_conversation_history_baseline VALUES
        ('${baseline}','${archiveImport}','${baseline}',now(),'native_openai_export','archive-proof');
      INSERT INTO comind.cm_archive_import VALUES
        ('${archiveImport}','${baseline}',1,'PASS'), ('${otherImport}','${baseline}',1,'PASS');
      INSERT INTO comind.cm_archive_conversation_observation VALUES
        ('${archiveImport}','sample','CFR test history',now(),3,0,'topology-proof','source-proof','{"current_node":"active"}'),
        ('${otherImport}','outside','Outside scope',now(),1,0,'different','outside','{}');
      INSERT INTO comind.cm_archive_node_observation VALUES
        ('${archiveImport}','sample','root',NULL,'m1','user',now(),'node-1','{"message":{"content":{"parts":["Root"]}}}'),
        ('${archiveImport}','sample','active','root','m2','assistant',now(),'node-2','{"message":{"content":{"parts":["Active"]}}}'),
        ('${archiveImport}','sample','alternate','root','m3','assistant',now(),'node-3','{"message":{"content":{"parts":["Alternate"]}}}');
    `);
    const retrieval = await readFile(new URL("../../db/migrations/20261026_013_conversation_history_hybrid_rag.sql", import.meta.url), "utf8");
    const extractor = retrieval.match(/CREATE OR REPLACE FUNCTION comind\.cm_archive_node_text\(p_raw_node jsonb\)[\s\S]+?\$\$;/)?.[0];
    assert.ok(extractor, "The canonical archive text extraction contract is present");
    await db.exec(extractor);
    await db.exec(`REVOKE ALL ON FUNCTION comind.cm_archive_node_text(jsonb) FROM PUBLIC; GRANT EXECUTE ON FUNCTION comind.cm_archive_node_text(jsonb) TO ${reader};`);
    const operation = await readFile(new URL("../../db/operations/chist_certified_history_console_test.sql", import.meta.url), "utf8");
    await db.exec(operation);
    await db.exec(`INSERT INTO comind_chist_console_test.scope VALUES (true,'${owner}','${baseline}');`);
    const permissions = await db.query(`
      SELECT has_function_privilege('authenticated','comind_chist_console_test.read_history(uuid,text,text,text)','EXECUTE') AS api,
        has_table_privilege('${login}','comind.cm_archive_conversation_observation','SELECT') AS direct_read,
        has_table_privilege('${login}','comind_chist_console_test.scope','UPDATE') AS scope_write
    `);
    assert.deepEqual(permissions.rows[0], { api: false, direct_read: false, scope_write: false });
    await db.exec(`SET ROLE ${login}`);
    async function read(subject, search, conversation, branch) {
      const { rows } = await db.query("SELECT comind_chist_console_test.read_history($1,$2,$3,$4) AS history",
        [subject, search, conversation, branch]);
      return rows[0].history;
    }
    assert.equal(await read(other, "", null, null), null);
    assert.equal(await read(owner, null, "outside", null), null);
    assert.equal(await read(owner, null, "sample", "unknown"), null);
    const matches = await read(owner, "cfr", null, null);
    assert.equal(matches.importId, archiveImport);
    assert.deepEqual(matches.matches.map(row => row.conversationId), ["sample"]);
    const active = await read(owner, null, "sample", null);
    assert.deepEqual(active.branches, [{ id: "active", active: true }, { id: "alternate", active: false }]);
    assert.deepEqual(active.nodes.map(row => row.nodeId), ["root", "active"]);
    const alternate = await read(owner, null, "sample", "alternate");
    assert.deepEqual(alternate.nodes.map(row => row.nodeId), ["root", "alternate"]);
    assert.equal(alternate.nodes[1].parentId, "root");
    assert.equal(alternate.nodes[1].text, "Alternate");
    assert.equal(alternate.topologyHash, active.topologyHash);
    await db.exec("RESET ROLE");
    await db.exec("UPDATE comind.cm_archive_import SET status='WARN'");
    await db.exec(`SET ROLE ${login}`);
    assert.equal(await read(owner, "", null, null), null);
    await db.exec("RESET ROLE");
    await db.exec("UPDATE comind.cm_archive_import SET status='PASS'; DELETE FROM comind.cm_agent_operations_operator");
    await db.exec(`SET ROLE ${login}`);
    assert.equal(await read(owner, "", null, null), null);
  } finally {
    await db.close();
  }
});
