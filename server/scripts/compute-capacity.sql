-- Read-only export for the private Test console. No journal bodies from unrelated work.
with reports as (
  select tags[2] as cutoff,body
  from comind.cm_journal_entry j join comind.cm_project p using(project_id)
  where p.project_code='COMIND' and tags[1]='finops-weekly'
    and tags[2] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  order by tags[2] desc limit 4
), weeks as (
  select cutoff,
    max(trim(split_part(line,'|',4))) filter(where line like '| Actions runs |%') as runs,
    max(trim(split_part(line,'|',4))) filter(where line like '| Failed runs |%') as failed,
    max(trim(split_part(line,'|',4))) filter(where line like '| Cancelled runs |%') as cancelled,
    max(trim(split_part(line,'|',4))) filter(where line like '| Test receipts observed |%') as receipts,
    max(trim(split_part(line,'|',4))) filter(where line like '| OpenAI Costs, USD |%') as costs
  from reports cross join lateral regexp_split_to_table(body,E'\n') line group by cutoff
), observations as (
  select body::jsonb as snapshot from comind.cm_journal_entry j join comind.cm_project p using(project_id)
  where p.project_code='COMIND' and tags[1]='finops-capacity' and tags[2]='v1'
  order by (body::jsonb->'current'->>'observedAt')::timestamptz desc limit 2
)
select jsonb_build_object('weeks',coalesce((select jsonb_agg(w order by cutoff) from weeks w),'[]'),
  'observations',coalesce((select jsonb_agg(snapshot order by (snapshot->'current'->>'observedAt')::timestamptz desc) from observations),'[]')) as report;
