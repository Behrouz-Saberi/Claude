#!/bin/sh
# Usage: ./restore.sh backups/20260101-020000   Replaces ALL current data with the backup.
set -eu
from=$(cd "$1" && pwd)
cd "$(dirname "$0")"
printf 'This replaces all current data with %s. Type yes: ' "$from"
read -r answer
[ "$answer" = yes ] || exit 1
docker compose up -d --wait db
docker compose run --rm migrate          # makes the application's database role
docker compose stop web api
docker compose exec -T db pg_restore -U faravar_owner -d faravar --clean --if-exists --single-transaction < "$from/faravar.dump"
docker compose run --rm -T api tar -C /data/evidence -xf - < "$from/evidence.tar"
docker compose run --rm migrate faravar check-audit
docker compose up -d --wait
