#!/bin/sh
# Throwaway PostgreSQL for the motion run's e2e and visual checks: container
# rf-int-pg-motion (user rootless docker, postgres:16-alpine on tmpfs), published on
# 127.0.0.1:4253 only, database readfine_e2e. Reuses a ready container, otherwise
# recreates it, then waits up to 60 s until it accepts connections. Quiet on success; a
# failed step prints the failing command's output to stderr and exits 1.
# Remove it afterwards: docker rm -f rf-int-pg-motion
C=rf-int-pg-motion
ready() { docker exec $C pg_isready -qh127.0.0.1 -Ureadfine "$@" >/dev/null 2>&1; }
if ! ready; then
  docker rm -f $C >/dev/null 2>&1 # there may be nothing to remove
  out=$(docker run -d --name $C -e POSTGRES_USER=readfine -e POSTGRES_PASSWORD=readfine -e POSTGRES_DB=readfine_e2e \
    -p 127.0.0.1:4253:5432 --tmpfs /var/lib/postgresql/data postgres:16-alpine 2>&1) ||
    { printf 'motion-e2e-db: docker run failed\n%s\n' "$out" >&2; exit 1; }
fi
i=0
until ready -dreadfine_e2e; do
  i=$((i+1))
  [ $i -lt 60 ] || { echo "motion-e2e-db: $C not ready after 60 s" >&2; docker logs --tail 20 $C >&2; exit 1; }
  sleep 1
done

# Playwright starts the app (webServer) before its global setup migrates, and the app
# reads app_settings at startup, so a fresh database is migrated here first. (CI runs no
# Playwright; ci.yml migrates only before pytest.) Only this container's readfine_e2e;
# needs `uv` on PATH.
cd "$(dirname "$0")/../backend" || exit 1
out=$(DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e \
SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd \
  uv run alembic upgrade head 2>&1) ||
  { printf 'motion-e2e-db: alembic upgrade failed\n%s\n' "$out" >&2; exit 1; }
