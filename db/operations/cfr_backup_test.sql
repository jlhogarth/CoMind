-- Read only. Use only on the canonical Test project, owner connection, UTC.
-- Wrap this single query as a subquery for chunked reads of content_b64.
with scoped as (
 select h.*,c.project_id, e as event_row,k as checkpoint_row,a as archive_row
 from comind.cm_cfr_project_hold h
 left join comind.cm_conversation c on c.conv_id=h.conv_id
 left join comind.cm_conversation_capture_event e on e.capture_event_id=h.event_id and e.conv_id=h.conv_id
 left join comind.cm_conversation_recovery_checkpoint k on k.checkpoint_id=h.checkpoint and k.conv_id=h.conv_id
 left join comind.cm_archive_conversation_observation a on a.import_id=h.archive_import and a.source_conversation_id=h.archive_thread
), payloads as (
 select kind,source_key,encode(digest,'hex') as held_sha256,held_at,conv_id,
 case kind when 'event' then to_jsonb(event_row)
  when 'checkpoint' then to_jsonb(checkpoint_row)
  when 'archive' then to_jsonb(archive_row)
  else version_record end::text as body,
 case when kind='archive' then archive_import is not null and archive_thread is not null
   and digest=sha256(convert_to(jsonb_build_object('import_id',archive_import,
    'source_conversation_id',archive_thread,'raw_source_hash',(archive_row).raw_source_hash,
    'topology_hash',(archive_row).topology_hash,'node_count',(archive_row).node_count,
    'message_count',(archive_row).message_count,'updated_at',(archive_row).updated_at,
    'mapped',(archive_row).node_count,'observed',(archive_row).node_count,
    'msgs',(archive_row).message_count)::text,'UTF8'))
   and not exists(select from comind.cm_archive_node_observation n
     where n.import_id=archive_import and n.source_conversation_id=archive_thread
       and (archive_row).raw_conversation->'mapping'->n.source_node_id is distinct from n.raw_node)
 else project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0'::uuid end as scoped_ok
 from scoped
), packed as (
 select count(*) n,
 bool_and(coalesce(scoped_ok,false) and body is not null and
   (kind='archive' or encode(sha256(convert_to(body,'UTF8')),'hex')=held_sha256)
   and body !~* '(bearer [a-z0-9_.-]{12}|sk-[a-zA-Z0-9_-]{24}|password"|access_token|claim_token|secret"|authorization":)') safe,
 convert_to(jsonb_build_object('format','cfr-held-v1','count',count(*),
   'rows',jsonb_agg(to_jsonb(p)-'scoped_ok' order by kind,source_key,held_sha256))::text,'UTF8') bytes
 from payloads p
)
select n,encode(sha256(bytes),'hex') sha256,octet_length(bytes) size_bytes,
 case when safe and n>0 then replace(encode(bytes,'base64'),chr(10),'') end content_b64
from packed
