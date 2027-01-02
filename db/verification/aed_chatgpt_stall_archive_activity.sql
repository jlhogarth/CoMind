-- Private historical activity for one registered work key ($1). An optional
-- hash ($2) of the observed user text with whitespace collapsed can match one
-- archived user message. Use NULL for counts only. No message text is returned.
WITH RECURSIVE binding AS MATERIALIZED (
  SELECT comind_pm.resolve_lane_conversation_binding(work_key) AS item
  FROM comind_pm.pm_work_items WHERE work_key=$1
), archive AS MATERIALIZED (
  SELECT c.import_id,c.source_conversation_id,c.updated_at AS archive_conversation_updated_at,b.certified_at,
         c.raw_conversation->>'current_node' AS tip
  FROM binding r
  JOIN comind.cm_archive_conversation_observation c ON c.source_conversation_id=r.item->>'externalConversationId'
  JOIN comind.cm_conversation_history_baseline b ON b.import_id=c.import_id
  WHERE r.item->>'status'='active' AND r.item->>'executionSurface'='chatgpt'
  ORDER BY b.certified_at DESC,b.baseline_id DESC LIMIT 1
), branch AS (
  SELECT n.source_node_id,n.parent_source_node_id,n.source_message_id,n.role,n.created_at,n.raw_node
  FROM archive a JOIN comind.cm_archive_node_observation n
    ON n.import_id=a.import_id AND n.source_conversation_id=a.source_conversation_id AND n.source_node_id=a.tip
  UNION ALL
  SELECT n.source_node_id,n.parent_source_node_id,n.source_message_id,n.role,n.created_at,n.raw_node
  FROM branch child CROSS JOIN archive a JOIN comind.cm_archive_node_observation n
    ON n.import_id=a.import_id AND n.source_conversation_id=a.source_conversation_id
  WHERE n.source_node_id=child.parent_source_node_id
) CYCLE source_node_id SET cycle_found USING visited_nodes,
message_lengths AS (
  SELECT n.role,n.created_at,n.source_message_id,part_stats.characters,
         CASE WHEN $2::text IS NOT NULL AND n.role='user' THEN
           encode(sha256(convert_to(btrim(regexp_replace(part_stats.text,'[[:space:]]+',' ','g')),'UTF8')),'hex')=$2
         ELSE false END AS matches_origin
  FROM branch n
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(char_length(p.value #>> '{}')),0)::bigint AS characters,
           string_agg(p.value #>> '{}',' ' ORDER BY p.position)
             FILTER (WHERE $2::text IS NOT NULL AND n.role='user') AS text
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n.raw_node #> '{message,content,parts}')='array'
      THEN n.raw_node #> '{message,content,parts}' ELSE '[]'::jsonb END) WITH ORDINALITY AS p(value,position)
    WHERE jsonb_typeof(p.value)='string'
  ) part_stats
  WHERE n.source_message_id IS NOT NULL AND n.role IN ('user','assistant')
    AND n.raw_node #> '{message,metadata,is_visually_hidden_from_conversation}' IS DISTINCT FROM 'true'::jsonb
)
SELECT $1::text AS work_key,'certified_export_active_branch' AS source_basis,
       a.certified_at,a.archive_conversation_updated_at,clock_timestamp() AS queried_at,
       count(*) FILTER (WHERE role='user') AS user_messages,
       count(*) FILTER (WHERE role='assistant' AND characters>0) AS assistant_text_messages,
       coalesce(sum(characters) FILTER (WHERE role='user'),0)::bigint AS user_characters,
       coalesce(sum(characters) FILTER (WHERE role='assistant'),0)::bigint AS assistant_characters,
       max(m.created_at) FILTER (WHERE role='user') AS last_user_at,
       max(m.created_at) FILTER (WHERE role='assistant' AND characters>0) AS last_assistant_text_at,
       count(*) FILTER (WHERE matches_origin) AS archived_origin_matches,
       CASE WHEN count(*) FILTER (WHERE matches_origin)=1 THEN
         min(m.source_message_id) FILTER (WHERE matches_origin) END AS archived_origin_message_id
FROM archive a LEFT JOIN message_lengths m ON true
WHERE EXISTS (SELECT 1 FROM branch WHERE parent_source_node_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM branch WHERE cycle_found)
GROUP BY a.certified_at,a.archive_conversation_updated_at;
