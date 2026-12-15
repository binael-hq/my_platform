#!/usr/bin/env bash
# =============================================================================
# Throwaway local Postgres = this branch's migrations + #40's
# (20261215000002_shopping_lists_manager_only_writes.sql: renaming / deleting a
# list needs members.manage), then a harness. ARCHITECTURE.md #57.
#
#   bash apps/cortex/scripts/local-pg-with-pr40.sh ../../apps/cortex/scripts/verify-shopping-share.ts
#   (the harness path is relative to packages/db, as with local-pg/run.sh)
#
# Same steps as packages/db/scripts/local-pg/run.sh (not changed here), plus one:
# #40's migration file is read from git (origin/feat/invites-1-list-owner-only,
# or PR40_REF) straight into the container — nothing is written to the repo.
# #40 is merged (renamed to 20261215000002), so the file in this branch is used as is.
#
# It never touches a real database: the only URL it hands out is 127.0.0.1.
# The container is deleted whatever happens (trap).
# =============================================================================
set -euo pipefail

HARNESS="${1:?usage: local-pg-with-pr40.sh <harness .ts path, relative to packages/db>}"
IMAGE="${LOCAL_PG_IMAGE:-public.ecr.aws/supabase/postgres:17.6.1.132}"
PORT="${LOCAL_PG_PORT:-55432}"
NAME="cortex-verify-pg40-$$"
PR40_REF="${PR40_REF:-origin/feat/invites-1-list-owner-only}"
PR40_FILE="20261215000002_shopping_lists_manager_only_writes.sql"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
DB_DIR="$REPO/packages/db"
MIGRATIONS="$DB_DIR/supabase/migrations"
LOCAL_PG="$DB_DIR/scripts/local-pg"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; echo "(container $NAME deleted)"; }
trap cleanup EXIT

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
echo "Started $NAME on 127.0.0.1:$PORT — waiting for Postgres…"
for _ in $(seq 1 60); do
  if docker exec "$NAME" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; then break; fi
  sleep 1
done
sleep 3 # the image runs its own init scripts after the first "ready"

docker cp "$LOCAL_PG/storage-stub.sql" "$NAME:/storage-stub.sql"
docker cp "$MIGRATIONS" "$NAME:/migrations"

if [ -f "$MIGRATIONS/$PR40_FILE" ]; then
  echo "#40's migration is already in this branch."
else
  git -C "$REPO" show "$PR40_REF:packages/db/supabase/migrations/$PR40_FILE" \
    | docker exec -i "$NAME" sh -c "cat > /migrations/$PR40_FILE"
  echo "Added #40's migration from $PR40_REF."
fi

docker exec "$NAME" sh -c '
  set -e
  psql -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -f /storage-stub.sql >/dev/null 2>&1
  psql -q -U supabase_admin -d postgres -c "alter table storage.objects owner to postgres; alter table storage.buckets owner to postgres; grant all on schema storage to postgres;" >/dev/null
  n=0
  for f in $(ls /migrations/*.sql | sort); do
    psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres -f "$f" >/dev/null 2>/tmp/err || { echo "MIGRATION FAILED: $f"; cat /tmp/err; exit 1; }
    n=$((n+1))
  done
  echo "Applied $n migrations from zero (this branch + #40)."
'

cd "$DB_DIR"
SUPABASE_DB_URL="postgresql://postgres:postgres@127.0.0.1:$PORT/postgres" pnpm exec tsx "$HARNESS"
