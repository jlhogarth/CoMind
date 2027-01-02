#!/usr/bin/env bash
set -euo pipefail

reject() { printf '%s\n' "$1" >&2; exit 2; }

[[ -z "${RAILWAY_PUBLIC_DOMAIN:-}" && -z "${RAILWAY_TCP_PROXY_DOMAIN:-}" && \
   -z "${DATABASE_URL:-}" && -z "${OPENAI_API_KEY:-}" ]] \
  || reject 'Temporal requires no public ingress or unrelated credentials'

volume=/var/lib/temporal
case "${FOUNDRY_HOST_PROVIDER:-railway}" in
  railway)
    [[ "${FOUNDRY_HOST_TEST_ONLY:-}" == true && "${RAILWAY_ENVIRONMENT_NAME:-}" == test ]] \
      || reject 'Temporal requires explicit Railway Test mode'
    [[ "${RAILWAY_ENVIRONMENT_ID:-}" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ && \
       "$RAILWAY_ENVIRONMENT_ID" == "${FOUNDRY_HOST_EXPECTED_ENVIRONMENT_ID:-}" && \
       "$RAILWAY_ENVIRONMENT_ID" != f9371d64-57a4-4b2e-8665-84fe040ef90c && \
       "$RAILWAY_ENVIRONMENT_ID" != b10f2849-a859-48f1-9613-c731c38e2f33 ]] \
      || reject 'Temporal requires a dedicated Railway Test environment'
    [[ "${RAILWAY_PRIVATE_DOMAIN:-}" =~ ^foundry-ops-001-temporal(-[a-z0-9-]+)?\.railway\.internal$ ]] \
      || reject 'Temporal requires the dedicated private service'
    volume_path="${RAILWAY_VOLUME_MOUNT_PATH:-}"
    listen_ip=0.0.0.0
    ;;
  gce)
    [[ "${FOUNDRY_HOST_TEST_ONLY:-}" == true && "${FOUNDRY_HOST_EXPECTED_GCE_INSTANCE_ID:-}" =~ ^[1-9][0-9]{0,19}$ && \
       "${FOUNDRY_HOST_GCE_REVISION:-}" =~ ^[0-9a-f]{40}$ ]] \
      || reject 'Temporal requires an exact Google Compute Engine Test instance and revision'
    metadata() {
      local result
      result=$(curl --fail --silent --show-error --max-time 2 --noproxy 169.254.169.254 \
        -H 'Metadata-Flavor: Google' --write-out '\n%header{metadata-flavor}' \
        "http://169.254.169.254/computeMetadata/v1/$1") || return 1
      [[ "${result##*$'\n'}" == Google ]] || return 1
      printf '%s' "${result%$'\n'Google}"
    }
    [[ "$(metadata project/project-id)" == comind-518105 && \
       "$(metadata instance/name)" == comind-foundry-569-test && \
       "$(metadata instance/id)" == "$FOUNDRY_HOST_EXPECTED_GCE_INSTANCE_ID" && \
       "$(metadata instance/zone)" =~ ^projects/522091904893/zones/us-central1-[a-z]$ && \
       "$(metadata instance/machine-type)" == projects/522091904893/machineTypes/e2-micro && \
       "$(metadata instance/service-accounts/default/email)" == comind-foundry-569-test@comind-518105.iam.gserviceaccount.com && \
       "$(metadata instance/attributes/comind-foundry-revision)" == "$FOUNDRY_HOST_GCE_REVISION" ]] \
      || reject 'Temporal requires the verified dedicated Google Compute Engine Test instance'
    volume_path="${FOUNDRY_HOST_GCE_HISTORY_MOUNT:-}"
    listen_ip=127.0.0.1
    ;;
  *) reject 'Unsupported Temporal Test host provider' ;;
esac

[[ "$volume_path" == "$volume" && -w "$volume" ]] && mountpoint -q "$volume" \
  || reject 'Temporal requires its own mounted and writable history volume'
[[ ! -L "$volume/temporal.db" ]] || reject 'Temporal refused a symlink for persistent history'
stop_at="${FOUNDRY_HOST_TEST_STOP_AT:-}"
[[ "$stop_at" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] \
  || reject 'Temporal requires an exact UTC cutoff'
canonical="$(date -u -d "$stop_at" '+%Y-%m-%dT%H:%M:%SZ')" || reject 'Invalid Temporal cutoff'
[[ "$canonical" == "$stop_at" ]] || reject 'Invalid Temporal cutoff'
remaining="$(( $(date -u -d "$stop_at" +%s) - $(date -u +%s) ))"
(( remaining > 6 && remaining <= 1800 )) || reject 'Temporal Test cutoff must be in the next 30 minutes'
umask 077

# Start shutdown before the cutoff and enforce a separate hard limit on this
# service. The worker has its own watchdog and need not be reachable at cutoff.
exec timeout --signal=TERM --kill-after=3s "$((remaining - 4))s" \
  temporal server start-dev --ip "$listen_ip" --port 7233 --headless \
  --namespace foundry-ops-001-test --db-filename "$volume/temporal.db"
