#!/usr/bin/env bash
# Restores an encrypted backup into an empty database. Run by hand; see docs/backups.md.
#
#   RESTORE_DATABASE_URL='<direct url of an empty database>' \
#     bash scripts/db-restore.sh mcr-backup-YYYY-MM-DD.dump.age <private key file>
#
#   LIVE_DATABASE_URL   optional: the old database, if it can still be read. Members who are not in
#                       it any more (they deleted their account since the backup) are deleted from
#                       the restored copy. Leave it out if members were deleted by mistake.
set -euo pipefail
umask 077

fail() { printf '[db-restore] %s\n' "$*" >&2; exit 1; }
log() { printf '[db-restore] %s\n' "$*"; }

BACKUP="${1:?Usage: db-restore.sh <backup.dump.age> <private key file>}"
KEY="${2:?Usage: db-restore.sh <backup.dump.age> <private key file>}"
TARGET="${RESTORE_DATABASE_URL:-}"
[ -n "$TARGET" ] || fail 'Set RESTORE_DATABASE_URL to the direct URL of an empty database.'
case "$TARGET" in *-pooler.*) fail 'Use the direct URL, without "-pooler" in the host.' ;; esac

sql() { psql "$TARGET" -XAt -v ON_ERROR_STOP=1 "$@"; }

TABLES="$(sql -c "select count(*) from pg_tables where schemaname in ('public', 'drizzle')")"
[ "$TABLES" = 0 ] || fail 'That database already has tables. Restore into an empty one; nothing was changed.'

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Read before restoring, so an unreadable or empty list stops here and never deletes everyone.
if [ -n "${LIVE_DATABASE_URL:-}" ]; then
  psql "$LIVE_DATABASE_URL" -XAt -v ON_ERROR_STOP=1 -c 'select id from "user"' > "$WORK/live"
  [ -s "$WORK/live" ] || fail 'LIVE_DATABASE_URL has no accounts. Nothing was changed.'
fi

log 'Decrypting'
age --decrypt --identity "$KEY" --output "$WORK/database.dump" "$BACKUP"
log 'Restoring'
pg_restore --dbname="$TARGET" --no-owner --no-privileges --exit-on-error --single-transaction \
  "$WORK/database.dump"

# Sign-ins and one-time codes from the backup's day must not work again.
sql -q -c 'delete from session; delete from verification; delete from member_sign_in_requests; delete from rate_limit;'

if [ -n "${LIVE_DATABASE_URL:-}" ]; then
  GONE="$({
    echo 'create temp table live (id text primary key);'
    echo 'copy live from stdin;'
    cat "$WORK/live"
    echo '\.'
    echo "with gone as (delete from \"user\" u where coalesce(u.role, '') not like '%admin%'
            and not exists (select from live where live.id = u.id) returning 1)
          select count(*) from gone;"
  } | sql -q)"
  log "Members who had since deleted their account, removed again: $GONE"
else
  log 'LIVE_DATABASE_URL not set: members who deleted their account since the backup are back.'
fi

log 'Rows restored:'
echo "select format('select %L, count(*) from %I.%I', schemaname || '.' || tablename, schemaname, tablename)
  from pg_tables where schemaname in ('public', 'drizzle') order by 1 \gexec" | sql -F ' '
log 'Chairs in this copy (check nobody here has lost access since):'
sql -F '  ' -c "select name, email, case when banned then 'deactivated' else 'active' end from \"user\" where role like '%admin%' order by name"
