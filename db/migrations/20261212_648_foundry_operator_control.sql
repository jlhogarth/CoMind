-- Private Test control journal. Only separately bound database principals may act.
begin;
create schema if not exists foundry648;
revoke all on schema foundry648 from public, anon, authenticated, service_role;

create table if not exists foundry648.review (
  discussion uuid primary key references comind.cm_foundry_deliberation(deliberation_id),
  version bigint not null default 0,
  plan jsonb,
  state text not null default 'intake',
  active_operation uuid,
  artifact text,
  builder name
);
create table if not exists foundry648.binding (
  discussion uuid references foundry648.review,
  principal name not null,
  duty text not null check (duty in ('owner','board','consultant','planner','runner','tester')),
  primary key (discussion,principal)
);
create table if not exists foundry648.event (
  discussion uuid references foundry648.review,
  version bigint not null,
  operation uuid not null unique,
  principal name not null,
  action text not null,
  payload jsonb not null,
  resulting_state text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (discussion,version)
);

-- The caller supplies the revision it actually saw. Retries return the original receipt.
create or replace function foundry648.act(
  target uuid, expected bigint, request_id uuid, command text, body jsonb
) returns foundry648.event
language plpgsql security definer set search_path = pg_catalog as $$
declare
  item foundry648.review;
  receipt foundry648.event;
  duty_name text;
  caller name := coalesce(nullif(current_setting('role'),'none')::name,session_user);
begin
  if caller='authenticated' then
    caller := ('user:'||auth.uid()::text)::name;
  end if;
  select * into strict item from foundry648.review where discussion=target for update;
  select duty into strict duty_name from foundry648.binding
    where discussion=target and principal=caller for share;
  select * into receipt from foundry648.event where operation=request_id;
  if found then
    if (receipt.discussion,receipt.version,receipt.principal,receipt.action,receipt.payload)
       is distinct from (target,expected+1,caller,command,body) then
      raise exception 'Conflicting replay';
    end if;
    if command='dispatch' and (item.active_operation is distinct from request_id
       or item.state<>'running') then
      raise exception 'Dispatch no longer active';
    end if;
    return receipt;
  end if;
  if expected is distinct from item.version or jsonb_typeof(body) is distinct from 'object'
     or request_id is null or octet_length(body::text)>65536 then
    raise exception 'Stale revision or invalid request';
  end if;

  case
    when command='comment' and length(btrim(body->>'text'))>0 then
      null;
    when command='plan' and duty_name in ('planner','owner')
         and item.active_operation is null and item.state not in ('stopped')
         and not exists (
           select from unnest(array['source','conclusion','objective','scope','owner',
             'cost','dependencies','steps','tests','rollback']) as field
           where jsonb_typeof(body->field) is distinct from 'string'
              or nullif(btrim(body->>field),'') is null
         ) then
      item.plan := body;
      item.artifact := null;
      item.builder := null;
      item.state := 'review';
    when command in ('approve','deny') and duty_name='owner' and item.state='review'
         and body->>'target'='Test' then
      item.state := case command when 'approve' then 'approved' else 'denied' end;
    when command='dispatch' and duty_name='runner' and item.state='approved'
         and body=jsonb_build_object('target','Test') then
      item.active_operation := request_id;
      item.builder := caller;
      item.state := 'running';
    when command in ('pause','revoke','stop') and duty_name='owner'
         and item.state not in ('stopped','stopping','revoking','revoked','denied') then
      item.state := case command
        when 'stop' then case when item.active_operation is null then 'stopped' else 'stopping' end
        when 'revoke' then case when item.active_operation is null then 'revoked' else 'revoking' end
        else case when item.active_operation is null then 'paused' else 'pausing' end end;
    when command='settle' and duty_name='runner' and item.builder=caller
         and item.active_operation= (body->>'operation')::uuid
         and body->>'effect' in ('completed','cancelled','failed')
         and length(btrim(body->>'evidence'))>0 then
      item.active_operation := null;
      if item.state='running' and body->>'effect'='completed' then
        if (body->>'sha256') is null or body->>'sha256' !~ '^[0-9a-f]{64}$' then
          raise exception 'Missing artifact digest';
        end if;
        item.artifact := body->>'sha256';
        item.state := 'built';
      else
        item.state := case item.state when 'stopping' then 'stopped'
          when 'revoking' then 'revoked' when 'pausing' then 'paused' else 'failed' end;
      end if;
    when command in ('pass','fail') and duty_name='tester' and caller<>item.builder
         and item.state='built' and body->>'sha256'=item.artifact
         and length(btrim(body->>'evidence'))>0 then
      item.state := case command when 'pass' then 'candidate' else 'failed' end;
    when command='authorize_test_release' and duty_name='owner' and item.state='candidate'
         and body=jsonb_build_object('target','Test','sha256',item.artifact) then
      item.state := 'release_authorized';
    else
      raise exception 'Action unavailable';
  end case;

  update foundry648.review set version=item.version+1, state=item.state, plan=item.plan,
    active_operation=item.active_operation, builder=item.builder, artifact=item.artifact
    where discussion=target;
  insert into foundry648.event(discussion,version,operation,principal,action,payload,resulting_state)
    values(target,item.version+1,request_id,caller,command,body,item.state)
    returning * into receipt;
  return receipt;
end $$;
revoke all on function foundry648.act(uuid,bigint,uuid,text,jsonb) from public, anon, authenticated, service_role;
revoke all on all tables in schema foundry648 from public, anon, authenticated, service_role;
-- Browser access is limited to individually bound human participants.
create or replace function public.foundry648_review(
  target uuid, expected bigint default null, request_id uuid default null,
  command text default null, body jsonb default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  member text;
  result jsonb;
begin
  if current_setting('role') <> 'authenticated' or auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  select duty into strict member from foundry648.binding where discussion=target
    and principal=('user:'||auth.uid()::text)::name and duty in ('owner','board','consultant');
  if command is not null then
    perform foundry648.act(target,expected,request_id,command,body);
  end if;
  select to_jsonb(r)||jsonb_build_object('duty',member,'events',coalesce((
    select jsonb_agg(to_jsonb(e) order by e.version) from foundry648.event e
      where e.discussion=target
  ),'[]'::jsonb)) into strict result from foundry648.review r where r.discussion=target;
  return result;
end $$;
revoke all on function public.foundry648_review(uuid,bigint,uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.foundry648_review(uuid,bigint,uuid,text,jsonb) to authenticated;
commit;
