with receipts as (
  select distinct on (provider_code,coalesce(provider_event_id::text,receipt_id::text))
    case when transaction_at >= :'cutoff'::date - 7 then 1 else 0 end as period,
    provider_code, currency, model_or_service, request_count, retry_count,
    input_tokens, cached_input_tokens, output_tokens, actual_cost, provider_reported_cost
  from comind.cm_api_cost_register_v
  where transaction_at >= :'cutoff'::date - 14 and transaction_at < :'cutoff'::date
    and source_ref like 'comind.cm_paid_api_execution:%'
    and project_code in ('CINT','COMIND')
  order by provider_code,coalesce(provider_event_id::text,receipt_id::text),
           provider_reported_cost nulls last, transaction_at desc, receipt_id
)
select coalesce(json_agg(row_to_json(r)), '[]') from receipts r;
