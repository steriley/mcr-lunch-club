#!/usr/bin/env bash
# Dumps the database, checks the dump restores, and writes an encrypted copy. Run weekly by
# .github/workflows/db-backup.yml; see docs/backups.md.
#
#   bash scripts/db-backup.sh <output directory>
#
#   BACKUP_DATABASE_URL    the database to copy: the direct (unpooled) URL of the read-only backup role
#   BACKUP_AGE_RECIPIENT   the age public key (age1…) to encrypt to
#   BACKUP_VERIFY_URL      an empty throwaway database to test the restore in
#
# The log is public in Actions, so this never prints a URL, a row or a count. Postgres errors can quote
# all three, so they are shown only outside Actions.
set -euo pipefail
umask 077

fail() { printf '[db-backup] %s\n' "$*" >&2; exit 1; }
log() { printf '[db-backup] %s\n' "$*"; }
# quietly <what failed> <command…>
quietly() {
  local what="$1"
  shift
  "$@" 2>"$WORK/errors" && return
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    fail "$what. The details are hidden because this log is public: run the script locally to see them (docs/backups.md)."
  fi
  cat "$WORK/errors" >&2
  fail "$what."
}

OUT="${1:?Usage: db-backup.sh <output directory>}"
[ -n "${BACKUP_DATABASE_URL:-}" ] || fail 'BACKUP_DATABASE_URL is not set (docs/backups.md, "Set up").'
[ -n "${BACKUP_AGE_RECIPIENT:-}" ] || fail 'BACKUP_AGE_RECIPIENT is not set (docs/backups.md, "Set up").'
[ -n "${BACKUP_VERIFY_URL:-}" ] || fail 'BACKUP_VERIFY_URL is not set.'
case "$BACKUP_AGE_RECIPIENT" in
  age1*) ;;
  *) fail 'BACKUP_AGE_RECIPIENT must be the public key, which starts "age1". If you pasted the private key, make a new pair.' ;;
esac
case "$BACKUP_DATABASE_URL" in
  *-pooler.*) fail 'BACKUP_DATABASE_URL is the pooled URL. Use the direct one, without "-pooler" in the host.' ;;
esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
DUMP="$WORK/database.dump"

# neon_auth belongs to Neon, which makes its own; the app does not use it.
log 'Dumping'
quietly 'The dump failed' pg_dump --dbname="$BACKUP_DATABASE_URL" --format=custom --no-owner --no-privileges \
  --exclude-schema=neon_auth --file="$DUMP"

log 'Restoring the dump into the throwaway database'
quietly 'The dump did not restore' pg_restore --dbname="$BACKUP_VERIFY_URL" --no-owner --no-privileges --exit-on-error \
  --single-transaction "$DUMP"
OK="$(quietly 'The restored copy could not be checked' psql "$BACKUP_VERIFY_URL" -XAtc "select exists (select from venues)
  and exists (select from venue_revisions)
  and exists (select from \"user\" where role like '%admin%')
  and exists (select from drizzle.__drizzle_migrations)")"
[ "$OK" = t ] || fail 'The restored copy has no venues, history, Chairs or migrations. Not keeping it.'

mkdir -p "$OUT"
FILE="$OUT/mcr-backup-$(date -u +%F).dump.age"
age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$FILE" "$DUMP"
# The upload is public, so make sure of it: an age file, not a dump (which starts "PGDMP").
[ "$(head -c 21 "$FILE")" = 'age-encryption.org/v1' ] || { rm -f "$FILE"; fail 'The output is not encrypted. Not keeping it.'; }
log "Wrote $(basename "$FILE")"
