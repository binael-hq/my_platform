#!/usr/bin/env bash
# =============================================================================
# Throwaway local Postgres for SQL-only verification harnesses.
#
#   bash packages/db/scripts/local-pg/run.sh scripts/verify-invite-links-sql.ts
#
# 1. Starts a NEW container from the supabase/postgres image (auth schema and
#    Supabase roles included), on 127.0.0.1 only.
# 2. Adds the test-only Storage stub (storage-stub.sql), then applies EVERY
#    migration in packages/db/supabase/migrations from zero, in order.
# 3. Runs the given harness against it (SUPABASE_DB_URL = the container).
# 4. Deletes the container, whatever happened (trap).
#
# It never touches a real database: the only URL it hands out is 127.0.0.1.
# =============================================================================
set -euo pipefail

HARNESS="${1:?usage: run.sh <harness .ts path, relative to packages/db>}"
IMAGE="${LOCAL_PG_IMAGE:-public.ecr.aws/supabase/postgres:17.6.1.132}"
PORT="${LOCAL_PG_PORT:-55432}"
NAME="cortex-verify-pg-$$"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB_DIR="$(cd "$HERE/../.." && pwd)"
MIGRATIONS="$DB_DIR/supabase/migrations"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; echo "(container $NAME deleted)"; }
trap cleanup EXIT

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
echo "Started $NAME on 127.0.0.1:$PORT — waiting for Postgres…"
for _ in $(seq 1 60); do
  if docker exec "$NAME" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; then break; fi
  sleep 1
done
sleep 3 # the image runs its own init scripts after the first "ready"

docker cp "$HERE/storage-stub.sql" "$NAME:/storage-stub.sql"
docker cp "$MIGRATIONS" "$NAME:/migrations"
docker exec "$NAME" sh -c '
  set -e
  psql -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -f /storage-stub.sql >/dev/null 2>&1
  psql -q -U supabase_admin -d postgres -c "alter table storage.objects owner to postgres; alter table storage.buckets owner to postgres; grant all on schema storage to postgres;" >/dev/null
  n=0
  for f in $(ls /migrations/*.sql | sort); do
    psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres -f "$f" >/dev/null 2>/tmp/err || { echo "MIGRATION FAILED: $f"; cat /tmp/err; exit 1; }
    n=$((n+1))
  done
  echo "Applied $n migrations from zero."
'

cd "$DB_DIR"
SUPABASE_DB_URL="postgresql://postgres:postgres@127.0.0.1:$PORT/postgres" pnpm exec tsx "$HARNESS"
