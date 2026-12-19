#!/usr/bin/env bash
# Collect read-only DRB-004 canary preflight evidence from an authenticated Google Cloud shell.
set -euo pipefail

project=comind-513807
expected_project_number=373198958202
viewer="comind-drb-runbook-viewer@${project}.iam.gserviceaccount.com"

if [[ $# -ne 1 || ! "$1" =~ ^[a-z]+-[a-z]+[0-9]+$ ]]; then
  printf 'Usage: bash scripts/runbook/drb004-cloud-preflight.sh REGION\n' >&2
  exit 2
fi
region=$1
command -v gcloud >/dev/null || { printf 'An authenticated gcloud installation is required.\n' >&2; exit 3; }
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

actual=$(gcloud projects describe "$project" --format='value(projectNumber)')
if [[ "$actual" != "$expected_project_number" ]]; then
  printf 'Project number mismatch. Preflight stopped.\n' >&2
  exit 4
fi
printf 'Project %s (%s), candidate region %s\n' "$project" "$actual" "$region"

printf '\nEnabled services relevant to the canary\n'
gcloud services list --enabled --project="$project" \
  --filter='config.name:(cloudscheduler.googleapis.com run.googleapis.com docs.googleapis.com iamcredentials.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com)' \
  --format='table(config.name)'

printf '\nDedicated Google Viewer\n'
gcloud iam service-accounts describe "$viewer" --project="$project" \
  --format='yaml(email,disabled)'
gcloud iam service-accounts keys list --iam-account="$viewer" --project="$project" \
  --managed-by=user --format='table(keyType,disabled)'
gcloud iam service-accounts get-iam-policy "$viewer" --project="$project" \
  --format='yaml(bindings)'

printf '\nBilling association\n'
gcloud billing projects describe "$project" --format='yaml(billingEnabled,billingAccountName)'

printf '\nCloud Run jobs in the candidate region\n'
gcloud run jobs list --project="$project" --region="$region" --format='table(metadata.name)'

printf '\nCloud Scheduler jobs in the candidate region\n'
gcloud scheduler jobs list --project="$project" --location="$region" \
  --format='table(name,state,schedule,timeZone)'

printf '\nInventory only. Confirm billing-account usage across projects, effective job-level permissions and the isolated stop rehearsal before activation.\n'
