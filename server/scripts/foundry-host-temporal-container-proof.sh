#!/usr/bin/env bash
set -euo pipefail

# Disposable GitHub-hosted Docker proof. Never points to a Railway service.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
receipt_dir="$1"
mkdir -p "$receipt_dir"
connection_env="$(cat /proc/sys/kernel/random/uuid)"
name="foundry-host-proof-${connection_env}"
volume="${name}-history"
workflow_id="${name}-workflow"
namespace=foundry-ops-001-test
temporal_image=comind/foundry-ops-569-temporal:ci
worker_image=comind/foundry-ops-569-worker:ci
terminal_deadline=

cleanup() {
  if docker container inspect "$name" >/dev/null 2>&1; then
    docker logs "$name" >"$receipt_dir/temporal.log" 2>&1 || true
    docker rm -f "$name" >/dev/null
  fi
  if docker volume inspect "$volume" >/dev/null 2>&1; then
    docker volume rm "$volume" >/dev/null
  fi
}
trap cleanup EXIT
docker volume create "$volume" >/dev/null

launch() {
  local stop_at="$1"
  docker run -d --name "$name" --network none --restart no --cpus 0.5 --memory 768m \
    -e FOUNDRY_HOST_TEST_ONLY=true -e RAILWAY_ENVIRONMENT_NAME=test \
    -e "RAILWAY_ENVIRONMENT_ID=$connection_env" -e "FOUNDRY_HOST_EXPECTED_ENVIRONMENT_ID=$connection_env" \
    -e RAILWAY_PRIVATE_DOMAIN=foundry-ops-001-temporal.railway.internal \
    -e "FOUNDRY_HOST_TEST_STOP_AT=$stop_at" -e RAILWAY_VOLUME_MOUNT_PATH=/var/lib/temporal \
    --mount "type=volume,src=$volume,dst=/var/lib/temporal" "$temporal_image" >/dev/null
}
wait_ready() {
  local attempt
  for attempt in $(seq 1 60); do
    if timeout 1s docker exec "$name" temporal operator cluster health >/dev/null 2>&1; then return; fi
    [[ "$(docker inspect --format '{{.State.Running}}' "$name")" == true ]] || return 1
    sleep 0.25
  done
  return 1
}

launch "$(date -u -d '+120 seconds' '+%Y-%m-%dT%H:%M:%SZ')"
wait_ready
docker exec "$name" temporal workflow start --type foundryTestTerminalWorkflow --namespace "$namespace" \
  --workflow-id "$workflow_id" --task-queue "$name" --execution-timeout 120s --id-reuse-policy RejectDuplicate --output json \
  >"$receipt_dir/temporal-started.json"
docker stop --time 5 "$name" >/dev/null
[[ "$(docker inspect --format '{{.State.Running}}' "$name")" == false ]]
docker rm "$name" >/dev/null

terminal_deadline="$(date -u -d '+32 seconds' '+%Y-%m-%dT%H:%M:%SZ')"
launch "$terminal_deadline"
wait_ready
docker exec "$name" temporal workflow describe --workflow-id "$workflow_id" --namespace "$namespace" --raw --output json \
  >"$receipt_dir/temporal-reopened.json"
python3 - "$receipt_dir" <<'PY'
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
before = json.loads((root / "temporal-started.json").read_text())
after = json.loads((root / "temporal-reopened.json").read_text())["workflowExecutionInfo"]["execution"]
assert before["workflowId"] == after["workflowId"]
assert before["runId"] == after["runId"]
print("Temporal history survived replacement of the server container")
PY
[[ "$(timeout 45s docker wait "$name")" == 124 ]]
[[ "$(docker inspect --format '{{.State.Running}}' "$name")" == false ]]
docker rm "$name" >/dev/null

launch "$terminal_deadline"
[[ "$(timeout 10s docker wait "$name")" == 2 ]]
docker rm "$name" >/dev/null
rc=0
docker run --rm --network none "$worker_image" >"$receipt_dir/worker-unbound.log" 2>&1 || rc=$?
[[ "$rc" == 1 ]]
grep -Fq 'Foundry requires a dedicated Railway Test environment' "$receipt_dir/worker-unbound.log"
cleanup
! docker container inspect "$name" >/dev/null 2>&1
! docker volume inspect "$volume" >/dev/null 2>&1
printf '%s\n' '{"proof":"temporal-container-persistence","sameWorkflowRun":true,"serverStoppedAtCutoff":true,"expiredRestartDenied":true,"unboundWorkerDenied":true,"disposableResourcesRemoved":true}' \
  >"$receipt_dir/temporal-host-proof.json"
