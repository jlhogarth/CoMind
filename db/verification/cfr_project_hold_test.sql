-- Reports aggregate evidence only. Repeated checks roll back both review receipts.
begin;
set local timezone='UTC';
set transaction isolation level repeatable read;
do $$
declare
 first_run jsonb;
 replay jsonb;
begin
 first_run := comind.cm_cfr_review_project();
 replay := comind.cm_cfr_review_project();
 if (replay->>'new_holds')::int<>0 or (first_run->>'archive_mismatches')::int<>0
 then raise exception 'Replay or archive mismatch'; end if;
 if exists(select from comind.cm_cfr_project_hold where version_record is not null
      and sha256(convert_to(version_record::text,'UTF8'))<>digest)
 then raise exception 'Version integrity failure'; end if;
 if exists(select from comind.cm_cfr_project_hold h join comind.cm_conversation c using(conv_id)
    where c.project_id<>'8ac9fab3-35df-48fb-b1df-95285fee9dc0')
 then raise exception 'Project isolation failure'; end if;
 if exists(select from unnest(array['anon','authenticated','service_role']) r
   where has_table_privilege(r,'comind.cm_cfr_project_hold','SELECT')
   or has_table_privilege(r,'comind.cm_cfr_project_review','SELECT')
   or has_function_privilege(r,'comind.cm_cfr_review_project()','EXECUTE'))
 then raise exception 'Role exposure'; end if;
 begin
   update comind.cm_cfr_project_hold set digest=digest where false;
   raise exception 'Hold mutation accepted';
 exception when raise_exception then
   if sqlerrm<>'CFR project evidence is append-only' then raise; end if;
 end;
end $$;
select kind,count(*) retained from comind.cm_cfr_project_hold group by kind order by kind;
rollback;
