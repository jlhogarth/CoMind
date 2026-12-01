-- Explicit CHIST-C01 installation for CoMind Supabase Test.
BEGIN;

CREATE SCHEMA IF NOT EXISTS comind_chist_console_test;
REVOKE ALL ON SCHEMA comind_chist_console_test FROM PUBLIC, anon, authenticated, service_role;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='comind_chist_console_test_login') THEN
    CREATE ROLE comind_chist_console_test_login NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
  END IF;
END
$role$;

CREATE TABLE IF NOT EXISTS comind_chist_console_test.scope (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  owner_user_id uuid NOT NULL REFERENCES comind.cm_agent_operations_operator(user_id) ON DELETE CASCADE,
  baseline_id uuid NOT NULL REFERENCES comind.cm_conversation_history_baseline(baseline_id)
);
REVOKE ALL ON TABLE comind_chist_console_test.scope FROM PUBLIC, anon, authenticated, service_role, comind_chist_console_test_login;
GRANT USAGE ON SCHEMA comind_chist_console_test TO comind_chist_console_test_login;
GRANT USAGE, CREATE ON SCHEMA comind_chist_console_test TO comind_conversation_history_reader;
GRANT SELECT ON TABLE comind_chist_console_test.scope TO comind_conversation_history_reader;

CREATE OR REPLACE FUNCTION comind_chist_console_test.read_history(
  p_subject uuid, p_search text, p_conversation text, p_branch text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $history$
DECLARE
  v_import uuid;
  v_source jsonb;
  v_summary jsonb;
  v_tip text;
  v_selected text;
  v_result jsonb;
BEGIN
  SELECT b.import_id, jsonb_build_object('importId',b.import_id,
    'certifiedAt',b.certified_at,'sourceKind',b.source_kind,'archiveHash',b.source_archive_sha256,
    'conversationCount',i.imported_conversation_count)
  INTO v_import, v_source
  FROM comind_chist_console_test.scope s
  JOIN comind.cm_conversation_history_baseline b USING (baseline_id)
  JOIN comind.cm_archive_import i ON i.import_id=b.import_id AND i.source_archive_id=b.source_archive_id
  WHERE s.singleton AND s.owner_user_id=p_subject
    AND b.source_kind='native_openai_export' AND i.status='PASS';
  IF v_import IS NULL THEN RETURN NULL; END IF;

  IF char_length(coalesce(p_search,''))>120 OR char_length(coalesce(p_conversation,''))>128
     OR char_length(coalesce(p_branch,''))>128
     OR (p_conversation IS NULL AND p_branch IS NOT NULL)
     OR (p_conversation IS NOT NULL AND p_search IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid certified history request';
  END IF;

  IF p_conversation IS NULL THEN
    SELECT jsonb_build_object(
      'matches',coalesce(jsonb_agg(to_jsonb(p) - 'ordinal' ORDER BY ordinal) FILTER (WHERE ordinal<=20),'[]'::jsonb),
      'more',count(*)>20
    ) INTO v_result
    FROM (
      SELECT c.source_conversation_id AS "conversationId", c.title,
             c.updated_at AS "updatedAt", c.message_count AS "messageCount",
             row_number() OVER (ORDER BY c.updated_at DESC NULLS LAST,c.source_conversation_id) AS ordinal
      FROM comind.cm_archive_conversation_observation c
      WHERE c.import_id=v_import
        AND strpos(lower(coalesce(c.title,'')),lower(btrim(coalesce(p_search,''))))>0
      ORDER BY c.updated_at DESC NULLS LAST,c.source_conversation_id LIMIT 21
    ) p;
    RETURN v_source || v_result;
  END IF;

  SELECT jsonb_build_object('conversationId',c.source_conversation_id,'title',c.title,
    'updatedAt',c.updated_at,'attachmentCount',c.attachment_reference_count,
    'topologyHash',c.topology_hash,'sourceHash',c.raw_source_hash,'messageCount',c.message_count),
    c.raw_conversation->>'current_node'
  INTO v_summary, v_tip
  FROM comind.cm_archive_conversation_observation c
  WHERE c.import_id=v_import AND c.source_conversation_id=p_conversation;
  IF v_summary IS NULL THEN RETURN NULL; END IF;

  WITH nodes AS MATERIALIZED (
    SELECT n.source_node_id,n.parent_source_node_id,n.source_message_id,n.role,n.created_at
    FROM comind.cm_archive_node_observation n
    WHERE n.import_id=v_import AND n.source_conversation_id=p_conversation
  ), tips AS (
    SELECT n.source_node_id,n.created_at FROM nodes n
    WHERE n.source_node_id=v_tip OR NOT EXISTS (
      SELECT 1 FROM nodes child WHERE child.parent_source_node_id=n.source_node_id
    )
  )
  SELECT jsonb_agg(jsonb_build_object('id',source_node_id,'active',source_node_id IS NOT DISTINCT FROM v_tip)
         ORDER BY (source_node_id IS NOT DISTINCT FROM v_tip) DESC,created_at DESC NULLS LAST,source_node_id),
         (array_agg(source_node_id ORDER BY (source_node_id IS NOT DISTINCT FROM v_tip) DESC,created_at DESC NULLS LAST,source_node_id))[1]
  INTO v_result,v_selected FROM tips;

  IF p_branch IS NOT NULL THEN
    IF NOT coalesce(v_result,'[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id',p_branch)) THEN RETURN NULL; END IF;
    v_selected := p_branch;
  END IF;

  RETURN v_source || v_summary || jsonb_build_object('branches',coalesce(v_result,'[]'::jsonb),
    'selectedBranch',v_selected,'nodes',(
    WITH RECURSIVE ancestry AS (
      SELECT n.source_node_id,n.parent_source_node_id,ARRAY[n.source_node_id] AS seen,0 AS depth
      FROM comind.cm_archive_node_observation n
      WHERE n.import_id=v_import AND n.source_conversation_id=p_conversation AND n.source_node_id=v_selected
      UNION ALL
      SELECT n.source_node_id,n.parent_source_node_id,a.seen||n.source_node_id,a.depth+1
      FROM ancestry a
      JOIN comind.cm_archive_node_observation n ON n.source_node_id=a.parent_source_node_id
      WHERE n.import_id=v_import AND n.source_conversation_id=p_conversation AND NOT n.source_node_id=ANY(a.seen)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('nodeId',n.source_node_id,'parentId',n.parent_source_node_id,
      'messageId',n.source_message_id,'role',n.role,'createdAt',n.created_at,
      'nodeHash',n.raw_node_hash,
      'content',jsonb_build_object('message',jsonb_build_object(
        'content',n.raw_node#>'{message,content}','text',n.raw_node#>'{message,text}'
      ))) ORDER BY a.depth DESC),'[]'::jsonb)
    FROM ancestry a JOIN comind.cm_archive_node_observation n USING (source_node_id)
    WHERE n.import_id=v_import AND n.source_conversation_id=p_conversation
  ));
END
$history$;

ALTER FUNCTION comind_chist_console_test.read_history(uuid,text,text,text) OWNER TO comind_conversation_history_reader;
REVOKE CREATE ON SCHEMA comind_chist_console_test FROM comind_conversation_history_reader;
REVOKE ALL ON FUNCTION comind_chist_console_test.read_history(uuid,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION comind_chist_console_test.read_history(uuid,text,text,text) TO comind_chist_console_test_login;
COMMIT;
