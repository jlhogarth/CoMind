#!/usr/bin/env bash
# Disposable PostgreSQL 17 cluster only. Accepts a local #645 source tree, never a URL.
set -euo pipefail
cd "$(dirname "$0")"
broker=$(realpath "${1:?Supply the checked-out #645 repository}/db/operations/agcol004")
test -f "$broker/continuity/forge/handler.ts"
dir=$(mktemp -d /tmp/issuer648.XXXXXXXX)
trap 'if test -e "$dir/db/postmaster.pid"; then pg_ctl -D "$dir/db" -m fast -w stop; fi; if test ! -e "$dir/db/postmaster.pid"; then rm -rf -- "$dir"; fi' EXIT
initdb -D "$dir/db" -U postgres --auth-local=trust --auth-host=reject --no-sync --locale=C -E UTF8 >/dev/null
test_script=verify_private_issuer.mjs
if [[ ${TEST_NATIVE_ISSUER:-0} == 1 ]]; then
  # Only postgres can enter without a password. All independent identities
  # authenticate to the disposable Unix socket via SCRAM, never TCP.
  printf '%s\n' 'local all postgres trust' 'local all all scram-sha-256' 'host all all 0.0.0.0/0 reject' 'host all all ::0/0 reject' > "$dir/db/pg_hba.conf"
  test_script=verify_native_issuer.mjs
fi
pg_ctl -D "$dir/db" -l "$dir/log" -o "-h '' -k $dir -p 5432" -w start
deno run --allow-read="$broker,$dir,.." --allow-write="$dir" --allow-env --allow-sys --allow-net=127.0.0.1 "$test_script" "$dir" "$broker"
