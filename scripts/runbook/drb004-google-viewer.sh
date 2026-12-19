#!/usr/bin/env bash
# DRB-004 keyless Test Viewer. Use --audit or --verify for read-only checks.
set -euo pipefail

# IAM reads can return NOT_FOUND while a newly created resource propagates.
# Apply backoff to reads only, and preserve the final diagnostic on failure.
read_iam() {
  local errors result status delay=0
  errors="$(mktemp)" || return
  for delay in 0 1 2 4 8 16 32 32; do
    if (( delay > 0 )); then
      if (( delay == 1 )); then
        echo 'Waiting for Google IAM readback. Only the read will be retried.' >&2
      fi
      sleep "$((delay + RANDOM % 2))"
    fi
    if result="$("$@" 2>"$errors")"; then
      cat "$errors" >&2
      rm -f -- "$errors"
      printf '%s\n' "$result"
      return 0
    else
      status=$?
    fi
    grep -Eq '(^|[[:space:]])NOT_FOUND:|HTTP Error 404([[:space:]]|:|$)' "$errors" || break
  done
  cat "$errors" >&2
  rm -f -- "$errors"
  return "$status"
}

mode="${1:---audit}"
project="${2:-comind-513807}"
if [[ $# -gt 2 || ( "$mode" != --audit && "$mode" != --apply && "$mode" != --verify ) ]]; then
  echo 'Usage: drb004-google-viewer.sh [--audit|--apply|--verify] [comind-513807|comind-518105]' >&2
  exit 2
fi
case "$project" in
  comind-513807) number=373198958202 ;;
  comind-518105) number=522091904893 ;;
  *) echo 'Unsupported RunBook Google Cloud project' >&2; exit 2 ;;
esac
account=comind-drb-runbook-viewer
email="${account}@${project}.iam.gserviceaccount.com"
for command in gcloud jq; do
  command -v "$command" >/dev/null || { echo "Missing dependency: $command" >&2; exit 4; }
done
if [[ "$project" == comind-518105 ]]; then
  selected="$(gcloud config get-value core/project --quiet 2>/dev/null)"
  [[ "${CLOUDSDK_CORE_PROJECT:-$selected}" == "$project" ]] || {
    echo "Select $project in Cloud Shell before using the corporate viewer target." >&2
    exit 3
  }
fi
identity="$(gcloud projects describe "$project" --format=json)"
jq -e --arg project "$project" --arg number "$number" \
  '.projectId == $project and (.projectNumber | tostring) == $number and .lifecycleState == "ACTIVE"' \
  <<<"$identity" >/dev/null || { echo 'CoMind project identity or state mismatch' >&2; exit 3; }

enabled="$(gcloud services list --enabled --project="$project" --format='value(config.name)')"
if ! grep -Fxq docs.googleapis.com <<<"$enabled"; then
  [[ "$project" == comind-518105 && "$mode" == --apply ]] ||
    { echo 'Google Docs API is not enabled' >&2; exit 3; }
  gcloud services enable docs.googleapis.com --project="$project" --quiet
  enabled="$(gcloud services list --enabled --project="$project" --format='value(config.name)')"
  grep -Fxq docs.googleapis.com <<<"$enabled" || { echo 'Google Docs API was not verified enabled' >&2; exit 3; }
fi
accounts="$(gcloud iam service-accounts list --project="$project" --format=json)"
jq -e 'type == "array"' <<<"$accounts" >/dev/null
if ! jq -e --arg email "$email" 'any(.[]; .email == $email)' <<<"$accounts" >/dev/null; then
  [[ "$mode" == --apply ]] || { echo 'Dedicated account absent'; exit 5; }
  gcloud iam service-accounts create "$account" --project="$project" --display-name='CoMind RunBook Test Viewer'
fi
data="$(read_iam gcloud iam service-accounts describe "$email" --project="$project" --format=json)"
jq -e --arg email "$email" '.email == $email and .disabled != true' <<<"$data" >/dev/null
keys="$(read_iam gcloud iam service-accounts keys list --iam-account="$email" --managed-by=user --project="$project" --format=json)"
jq -e 'type == "array" and length == 0' <<<"$keys" >/dev/null || { echo 'Unexpected user-managed key'; exit 3; }
policy="$(gcloud projects get-iam-policy "$project" --format=json)"
jq -e --arg identity "serviceAccount:$email" 'all(.bindings[]?; (.members | index($identity)) == null)' <<<"$policy" >/dev/null || {
  echo 'Unexpected project-level grant to RunBook Viewer'; exit 3;
}
pool=comind-drb-test
provider=github-runbook
resource="projects/$number/locations/global/workloadIdentityPools/$pool"
member="principalSet://iam.googleapis.com/$resource/attribute.repository_id/1028814081"
condition="assertion.repository_id == '1028814081' && assertion.repository_owner_id == '83435038' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == 'jlhogarth/CoMind/.github/workflows/drb-004-runbook-test.yml@refs/heads/main' && (assertion.event_name == 'schedule' || assertion.event_name == 'workflow_dispatch')"
mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.repository_owner_id=assertion.repository_owner_id,attribute.ref=assertion.ref,attribute.workflow_ref=assertion.workflow_ref,attribute.event_name=assertion.event_name"
pools="$(gcloud iam workload-identity-pools list --location=global --project="$project" --format=json)"
jq -e 'type == "array"' <<<"$pools" >/dev/null
if ! jq -e --arg pool "$resource" 'any(.[]; .name == $pool)' <<<"$pools" >/dev/null; then
  [[ "$mode" == --apply ]] || { echo 'Dedicated workload pool absent'; exit 5; }
  gcloud iam workload-identity-pools create "$pool" --location=global --project="$project" --display-name='CoMind RunBook Test'
fi
pool_data="$(read_iam gcloud iam workload-identity-pools describe "$pool" --location=global --project="$project" --format=json)"
jq -e '.state == "ACTIVE" and .disabled != true' <<<"$pool_data" >/dev/null
provider_name="$resource/providers/$provider"
providers="$(read_iam gcloud iam workload-identity-pools providers list --workload-identity-pool="$pool" --location=global --project="$project" --format=json)"
jq -e --arg provider "$provider_name" 'type == "array" and all(.[]; .name == $provider)' <<<"$providers" >/dev/null ||
  { echo 'Unexpected provider in the scheduler pool' >&2; exit 3; }
if jq -e 'length == 0' <<<"$providers" >/dev/null; then
  [[ "$mode" == --apply ]] || { echo 'Dedicated GitHub provider absent'; exit 5; }
  gcloud iam workload-identity-pools providers create-oidc "$provider" --workload-identity-pool="$pool" --location=global --project="$project" --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping="$mapping" --attribute-condition="$condition"
fi
provider_data="$(read_iam gcloud iam workload-identity-pools providers describe "$provider" --workload-identity-pool="$pool" --location=global --project="$project" --format=json)"
jq -e --arg cond "$condition" --arg issuer https://token.actions.githubusercontent.com --arg mapping "$mapping" '.state == "ACTIVE" and .disabled != true and .attributeCondition == $cond and .oidc.issuerUri == $issuer and ((.oidc.allowedAudiences // []) | length == 0) and .attributeMapping == ($mapping | split(",") | map(split("=") | {key: .[0], value: .[1]}) | from_entries)' <<<"$provider_data" >/dev/null || {
  echo 'RunBook provider trust differs from the reviewed condition'; exit 3;
}
account_policy="$(read_iam gcloud iam service-accounts get-iam-policy "$email" --project="$project" --format=json)"
if ! jq -e --arg member "$member" 'all(.bindings[]? | select(.role == "roles/iam.workloadIdentityUser" or .role == "roles/iam.serviceAccountTokenCreator"); .role == "roles/iam.workloadIdentityUser" and all(.members[]; . == $member))' <<<"$account_policy" >/dev/null; then
  echo 'Unexpected impersonation grant'; exit 3
fi
if ! jq -e --arg member "$member" 'any(.bindings[]?; .role == "roles/iam.workloadIdentityUser" and (.members | index($member) != null))' <<<"$account_policy" >/dev/null; then
  [[ "$mode" == --apply ]] || { echo 'Scoped impersonation grant absent'; exit 5; }
  gcloud iam service-accounts add-iam-policy-binding "$email" --project="$project" --role=roles/iam.workloadIdentityUser --member="$member" --condition=None >/dev/null
fi
account_policy="$(read_iam gcloud iam service-accounts get-iam-policy "$email" --project="$project" --format=json)"
jq -e --arg member "$member" 'any(.bindings[]?; .role == "roles/iam.workloadIdentityUser" and (.members | index($member) != null))' <<<"$account_policy" >/dev/null || { echo 'Scoped grant readback failed'; exit 3; }
printf 'DRB_GOOGLE_VIEWER_READY=true\nDRB_GOOGLE_VIEWER_EMAIL=%s\nDRB_GOOGLE_PROJECT=%s\n' "$email" "$project"
