-- T2, #643 isolated Test. Keep the reviewer envelope on its one expiring run pair.
begin;
alter table agcol004.forge_host_admission
  add column if not exists signed_ballot jsonb
  check (signed_ballot is null or
    (reviewer_run_id is not null and jsonb_typeof(signed_ballot)='object'
     and signed_ballot ?& array['message','signature']
     and octet_length(signed_ballot::text) <= 16000));
commit;
