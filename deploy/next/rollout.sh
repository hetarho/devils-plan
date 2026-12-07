#!/bin/sh
# Rolls the rebuilt stack out on the VPS (ARCH-9, ARCH-12), run by .github/workflows/deploy.yml in
# /srv/devils-plan-next beside compose.yml:
#   sh rollout.sh <api tag> <static tag>
# The api tag is the last commit that changed apps/server or packages/, so a push that leaves them
# untouched hands in the running tag and api is never restarted. Order: memory check, db, migrate,
# api and its health check, then static; the backup service starts beside db. A failed api or
# static step puts the previous tag back.
# ROLLOUT_LOCAL=1 rehearses with images already on this machine: no pull and no image prune.
# MEMINFO overrides /proc/meminfo for that rehearsal.
set -eu

new_api="${1:?usage: sh rollout.sh <api tag> <static tag>}"
new_static="${2:?usage: sh rollout.sh <api tag> <static tag>}"
local_run="${ROLLOUT_LOCAL:-0}"
meminfo="${MEMINFO:-/proc/meminfo}"

compose() {
  docker compose -f compose.yml "$@"
}
get_env() {
  sed -n "s/^$1=//p" .env | tail -n 1
}
set_env() {
  if grep -q "^$1=" .env; then
    sed -i "s|^$1=.*|$1=$2|" .env
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}
running() {
  [ -n "$(compose ps -q --status running "$1" 2>/dev/null)" ]
}
pull() {
  [ "$local_run" = 1 ] || compose pull "$1"
}
# A service's mem_limit in MB as compose resolves it.
limit_mb() {
  bytes="$(compose config --format json "$1" | sed -n 's/.*"mem_limit": *"\{0,1\}\([0-9][0-9]*\)"\{0,1\}.*/\1/p' | head -n 1)"
  echo $(( ${bytes:-0} / 1048576 ))
}

# Every value is read from .env, which only this script and the owner write; the environment the
# workflow passes in never shadows it.
unset API_TAG STATIC_TAG API_UPSTREAM STATIC_UPSTREAM POSTGRES_PASSWORD 2>/dev/null || true
touch .env
chmod 600 .env
[ -n "$(get_env API_UPSTREAM)" ] || set_env API_UPSTREAM devils-plan-next-api
[ -n "$(get_env STATIC_UPSTREAM)" ] || set_env STATIC_UPSTREAM devils-plan-next-static
[ -n "$(get_env POSTGRES_PASSWORD)" ] ||
  set_env POSTGRES_PASSWORD "$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
old_api="$(get_env API_TAG)"
old_static="$(get_env STATIC_TAG)"
# compose resolves every service's image, so a first rollout seeds both tags before anything runs.
[ -n "$old_api" ] || set_env API_TAG "$new_api"
[ -n "$old_static" ] || set_env STATIC_TAG "$new_static"

# The memory every service that is not running yet will take must be free now (ARCH-9).
need=0
starting=""
for service in db backup api static; do
  running "$service" && continue
  need=$((need + $(limit_mb "$service")))
  starting="$starting $service"
done
if [ "$need" -gt 0 ]; then
  available="$(awk '/^MemAvailable:/ { print int($2 / 1024) }' "$meminfo")"
  if [ "$available" -lt "$need" ]; then
    echo "Not enough memory on the VPS: starting${starting} needs ${need} MB (PostgreSQL's mem_limit is $(limit_mb db) MB in compose.yml) but ${available} MB is available. Raise the VPS plan or free memory, then rerun the workflow." >&2
    exit 1
  fi
  echo "memory: ${available} MB available, ${need} MB needed to start${starting}"
fi

logs() {
  compose logs --no-color --tail 50 "$1" >&2 || true
}

pull db
compose up -d --wait --wait-timeout 90 db || { logs db; exit 1; }

# The daily dump service (deploy/next/backup); recreated only when its script or config changed.
pull backup
mkdir -p backups
compose up -d --no-deps backup || { logs backup; exit 1; }

# api: migrate, roll out and wait for /api/health; untouched when its tag is the running one.
restore_api() {
  logs api
  if [ -n "$old_api" ]; then
    set_env API_TAG "$old_api"
    compose up -d --no-deps api || true
  fi
  echo "api rollout to ${new_api} failed; kept ${old_api:-nothing}" >&2
  exit 1
}
if [ "$new_api" = "$old_api" ] && running api; then
  echo "api unchanged at ${new_api}; not restarted"
else
  set_env API_TAG "$new_api"
  pull api || restore_api
  compose run --rm --no-deps -T api node dist/migrate.js || restore_api
  compose up -d --no-deps --wait --wait-timeout 90 api || restore_api
  compose exec -T api wget -q -O - http://127.0.0.1:8080/api/health || restore_api
  echo
  echo "api rolled out ${new_api}"
fi

# static, after api, so a page only arrives once the server it talks to answers.
restore_static() {
  logs static
  if [ -n "$old_static" ]; then
    set_env STATIC_TAG "$old_static"
    compose up -d --no-deps static || true
  fi
  echo "static rollout to ${new_static} failed; kept ${old_static:-nothing}" >&2
  exit 1
}
set_env STATIC_TAG "$new_static"
pull static || restore_static
compose up -d --no-deps --wait --wait-timeout 60 static || restore_static
echo "static rolled out ${new_static}"

# As the legacy rollout: drop images no container uses that are older than two weeks.
[ "$local_run" = 1 ] || docker image prune -a -f --filter "until=336h"
