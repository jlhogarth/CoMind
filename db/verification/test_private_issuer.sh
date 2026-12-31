#!/usr/bin/env bash
# Disposable PostgreSQL 17 cluster only. Accepts a local #645 source tree, never a URL.
set -euo pipefail
cd "$(dirname "$0")"
broker=$(realpath "${1:?Supply the checked-out #645 repository}/db/operations/agcol004")
test -f "$broker/continuity/forge/handler.ts"
dir=$(mktemp -d /tmp/issuer648.XXXXXXXX)
trap 'if test -e "$dir/db/postmaster.pid"; then pg_ctl -D "$dir/db" -m fast -w stop; fi; if test ! -e "$dir/db/postmaster.pid"; then rm -rf -- "$dir"; fi' EXIT
initdb -D "$dir/db" -U postgres --auth-local=trust --auth-host=reject --no-sync --locale=C -E UTF8 >/dev/null
pg_ctl -D "$dir/db" -l "$dir/log" -o "-h '' -k $dir -p 5432" -w start
deno run --allow-read="$broker,$dir,.." --allow-write="$dir" --allow-env --allow-sys --allow-net=127.0.0.1 verify_private_issuer.mjs "$dir" "$broker"
