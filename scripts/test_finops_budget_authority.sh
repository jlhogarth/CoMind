#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required for isolated budget-authority verification." >&2
  exit 2
fi

# Validate the configured destination rather than inet_server_addr(). In GitHub Actions,
# PostgreSQL runs in a service container and legitimately reports its Docker bridge
# address even though the client connection is explicitly routed through localhost.
DATABASE_URL="${DATABASE_URL}" python3 <<'PY'
import os
import sys
from urllib.parse import urlparse

parsed = urlparse(os.environ['DATABASE_URL'])
allowed_hosts = {'localhost', '127.0.0.1', '::1', 'db'}
if parsed.scheme not in {'postgres', 'postgresql'}:
    print('Budget-authority verification requires a PostgreSQL URL.', file=sys.stderr)
    raise SystemExit(2)
if parsed.hostname not in allowed_hosts or parsed.path != '/comind_ci':
    print('Refusing budget-authority verification outside local isolated comind_ci.', file=sys.stderr)
    raise SystemExit(2)
PY

database_name="$(psql "${DATABASE_URL}" -X -Atc "SELECT current_database();")"
if [[ "${database_name}" != "comind_ci" ]]; then
  echo "Refusing budget-authority verification outside comind_ci." >&2
  exit 2
fi

psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/test/finops_budget_authority_prerequisites.sql"
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/20260910_001_comind_finops_resource_governor.sql"
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/20261008_001_paid_provider_budget_authority_hardening.sql"

# Prove the hardening migration itself is safe to reapply.
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/20261008_001_paid_provider_budget_authority_hardening.sql"

psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261008_001_paid_provider_budget_authority_hardening.sql"

provider_id="$(psql "${DATABASE_URL}" -X -Atc "SELECT id FROM public.comind_service_providers WHERE provider_code = 'openai';")"
agent_id="$(psql "${DATABASE_URL}" -X -Atc "SELECT id FROM public.agents WHERE name = 'FinOps and Resource Governor' ORDER BY id LIMIT 1;")"

if [[ -z "${provider_id}" || -z "${agent_id}" ]]; then
  echo "Required FinOps provider or agent seed was not created." >&2
  exit 1
fi

# Quiet mode is required here because command substitution must capture only the
# RETURNING scalar, never psql's INSERT command-status tag.
envelope_id="$(psql "${DATABASE_URL}" -X -Atq -c "
  INSERT INTO public.comind_workflow_cost_envelopes (
    owner_agent_id, objective, environment, capability_level,
    estimated_cost, soft_limit_amount, hard_limit_amount,
    max_iterations, max_duration_seconds, status
  ) VALUES (
    '${agent_id}'::uuid,
    'NCAP-001 concurrent reservations against a ten-dollar Test budget',
    'test',
    2,
    0,
    8.000000000000,
    10.000000000000,
    4,
    300,
    'authorized'
  ) RETURNING id;
")"

race_dir="$(mktemp -d)"
trap 'rm -rf "${race_dir}"' EXIT

reserve_one() {
  local key="$1"
  local output="$2"
  psql "${DATABASE_URL}" -X -Atq -v ON_ERROR_STOP=1 >"${output}" <<SQL
SELECT approved::text || '|' || COALESCE(reservation_id::text, '') || '|' || COALESCE(reservation_status, '')
FROM public.comind_reserve_paid_provider_cost(
  ${envelope_id},
  ${provider_id},
  '${agent_id}'::uuid,
  'concurrent-paid-call',
  '${key}',
  6.000000000000,
  NOW() + INTERVAL '5 minutes'
);
SQL
}

reserve_one 'issue57-race-a' "${race_dir}/a.out" &
pid_a=$!
reserve_one 'issue57-race-b' "${race_dir}/b.out" &
pid_b=$!

wait "${pid_a}"
wait "${pid_b}"

mapfile -t race_results < <(cat "${race_dir}/a.out" "${race_dir}/b.out" | sed '/^[[:space:]]*$/d')

if [[ "${#race_results[@]}" -ne 2 ]]; then
  printf 'Expected two concurrent reservation results, got %s\n' "${#race_results[@]}" >&2
  printf '%s\n' "${race_results[@]}" >&2
  exit 1
fi

approved_count="$(printf '%s\n' "${race_results[@]}" | grep -c '^true|' || true)"
denied_count="$(printf '%s\n' "${race_results[@]}" | grep -c '^false|' || true)"

if [[ "${approved_count}" -ne 1 || "${denied_count}" -ne 1 ]]; then
  echo "Concurrent reservations did not serialize to exactly one approval and one denial." >&2
  printf '%s\n' "${race_results[@]}" >&2
  exit 1
fi

race_state="$(psql "${DATABASE_URL}" -X -Atc "
  SELECT
    reserved_cost::text || '|' ||
    actual_cost::text || '|' ||
    hard_limit_amount::text || '|' ||
    (SELECT COUNT(*) FROM public.comind_cost_reservations
      WHERE envelope_id = ${envelope_id} AND status = 'reserved')::text || '|' ||
    (SELECT COUNT(*) FROM public.comind_cost_reservation_events
      WHERE envelope_id = ${envelope_id} AND event_type = 'reserved')::text
  FROM public.comind_workflow_cost_envelopes
  WHERE id = ${envelope_id};
")"

IFS='|' read -r reserved_cost actual_cost hard_limit reservation_count event_count <<<"${race_state}"

if [[ "${reserved_cost}" != "6.000000000000" \
   || "${actual_cost}" != "0.000000000000" \
   || "${hard_limit}" != "10.000000000000" \
   || "${reservation_count}" != "1" \
   || "${event_count}" != "1" ]]; then
  echo "Concurrent reservation accounting is inconsistent: ${race_state}" >&2
  exit 1
fi

oversubscribed="$(psql "${DATABASE_URL}" -X -Atc "
  SELECT CASE WHEN actual_cost + reserved_cost > hard_limit_amount THEN 'true' ELSE 'false' END
  FROM public.comind_workflow_cost_envelopes
  WHERE id = ${envelope_id};
")"

if [[ "${oversubscribed}" != "false" ]]; then
  echo "Concurrent reservations oversubscribed the hard budget." >&2
  exit 1
fi

printf 'Paid-provider budget authority verification passed. Race results: %s ; %s\n' \
  "${race_results[0]}" "${race_results[1]}"

# #590: reuse this isolated database and retire the unspent same-envelope fixture.
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 -c "
  SELECT public.comind_close_unspent_paid_provider_reservation(id,'cancelled','fixture_closed')
  FROM public.comind_cost_reservations WHERE envelope_id=${envelope_id} AND status='reserved';"
shared="${repository_root}/db/migrations/20261217_001_shared_test_monthly_admission.sql"
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 -f "$shared" -f "$shared" \
  -f "${repository_root}/db/migrations/verify_20261217_001_shared_test_monthly_admission.sql"
guard="${repository_root}/db/migrations/20261219_001_shared_monthly_admission_guards.sql"
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 -f "$guard" -f "$guard" \
  -f "${repository_root}/db/migrations/verify_20261219_001_shared_monthly_admission_guards.sql"
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.comind_budget_policies(
    policy_name,environment,period_type,soft_limit_amount,hard_limit_amount,effective_from,effective_until)
  VALUES ('comind-shared-test-monthly-usd','test','monthly',8,10,
    date_trunc('month',now(),'America/Indiana/Indianapolis'),
    (date_trunc('month',now() AT TIME ZONE 'America/Indiana/Indianapolis') + interval '1 month')
      AT TIME ZONE 'America/Indiana/Indianapolis');"
new_envelope() {
  psql "${DATABASE_URL}" -X -Atq -v ON_ERROR_STOP=1 -c "
    INSERT INTO public.comind_workflow_cost_envelopes(owner_agent_id,objective,environment,
      capability_level,estimated_cost,soft_limit_amount,hard_limit_amount,max_iterations,max_duration_seconds,status)
    VALUES ('${agent_id}'::uuid,'shared-race','test',2,0,8,10,4,300,'authorized') RETURNING id;"
}
left_id="$(new_envelope)"
right_id="$(new_envelope)"
psql "${DATABASE_URL}" -X -v ON_ERROR_STOP=1 -c "UPDATE public.comind_workflow_cost_envelopes SET environment='development' WHERE id=$right_id;"
(envelope_id="$left_id"; reserve_one 'shared-left' "${race_dir}/left.out") &
pid_a=$!
(envelope_id="$right_id"; reserve_one 'shared-right' "${race_dir}/right.out") &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
test "$(cat "${race_dir}"/{left,right}.out | cut -d'|' -f1 | sort | paste -sd, -)" = 'false,true'
test "$(psql "${DATABASE_URL}" -X -Atq -v ON_ERROR_STOP=1 -c "
  SELECT count(*)=1 AND sum(reserved_amount)=6 FROM public.comind_cost_reservations
  WHERE envelope_id IN ($left_id,$right_id) AND status='reserved';")" = t
echo 'Shared monthly cross-envelope admission passed.'
