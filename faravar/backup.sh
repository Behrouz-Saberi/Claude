#!/bin/sh
# Usage: ./backup.sh [folder]   Writes the database and the evidence files of the same moment.
set -eu
cd "$(dirname "$0")"
out=${1:-backups}/$(date +%Y%m%d-%H%M%S)
umask 077
mkdir -p "$out"
# The database comes first: a file added in between is then extra, never missing.
docker compose exec -T db pg_dump -U faravar_owner -Fc faravar > "$out/faravar.dump"
docker compose exec -T api tar -C /data/evidence -cf - . > "$out/evidence.tar"
docker compose exec -T db pg_restore -l < "$out/faravar.dump" > /dev/null
echo "$out"
