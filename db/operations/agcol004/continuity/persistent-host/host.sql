create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists pgsodium;
create schema agcol004_host;
revoke all on schema agcol004_host from public,anon,authenticated,service_role;
create table agcol004_host.identity (singleton boolean primary key check(singleton), public_key bytea not null, secret_id uuid not null);
do $$ declare pair pgsodium.crypto_sign_keypair; begin
 select * into strict pair from pgsodium.crypto_sign_seed_new_keypair(pgsodium.crypto_sign_new_seed());
 insert into agcol004_host.identity values(true,pair.public,vault.create_secret(encode(pair.secret,'hex'),'agcol004_host_ed25519'));
end $$;
create table agcol004_host.transport (singleton boolean primary key check(singleton),request_id bigint,sent_at timestamptz);
insert into agcol004_host.transport(singleton) values(true);
create function agcol004_host.tick() returns void language plpgsql set search_path=pg_catalog as $$
declare s agcol004_host.transport; reply jsonb; answer text; id uuid; challenge uuid;
 payload text; signature text; next_request bigint;
begin
 select * into strict s from agcol004_host.transport where singleton for update;
 if s.request_id is not null then
   select case when status_code=200 and content is json object then content::jsonb end
     into reply from net._http_response r where r.id=s.request_id;
   if not found and s.sent_at>clock_timestamp()-interval '30 seconds' then return; end if;
   if reply->>'id' ~ '^[0-9a-f-]{36}$' and reply->>'challenge' ~ '^[0-9a-f-]{36}$' then
     id:=(reply->>'id')::uuid; challenge:=(reply->>'challenge')::uuid;
     answer:=encode(sha256(convert_to('AGCOL-004:'||id::text||':'||challenge::text,'UTF8')),'hex');
   end if;
 end if;
 payload:=jsonb_build_object('aud','agcol004-canonical-probe-v1','seq',floor(extract(epoch from clock_timestamp())*1000)::bigint,'task',id,'proof',answer)::text;
 select encode(pgsodium.crypto_sign_detached(convert_to(payload,'UTF8'),decode(k.decrypted_secret,'hex')),'hex') into strict signature
 from agcol004_host.identity i join vault.decrypted_secrets k on k.id=i.secret_id;
 select net.http_post(url:='https://sbgfuanxiqepcoboxzcl.supabase.co/functions/v1/agcol004-host-intake',
 body:=payload::jsonb,headers:=jsonb_build_object('Content-Type','application/json','x-host-proof',signature),timeout_milliseconds:=12000) into next_request;
 update agcol004_host.transport set request_id=next_request,sent_at=clock_timestamp() where singleton;
end $$;
revoke all on function agcol004_host.tick() from public,anon,authenticated,service_role;
select cron.schedule('agcol004-persistent-host','* * * * *','select agcol004_host.tick()');