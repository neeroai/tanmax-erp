#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Applies packages/database/supabase/migrations to a database that already
# belongs to another system (tanmax.ai's production project), in file order.
#
# Why not `supabase migration up`/`db push`: that database records 63 versions
# of its own in supabase_migrations.schema_migrations that are not in this
# directory, so the CLI aborts with "Remote migration versions not found in
# local migrations directory", and Carbon's dev auto-repair would delete those
# rows. This script keeps its own ledger, supabase_migrations.carbon_migrations,
# and never touches schema_migrations.
#
# Each file runs in one transaction together with its ledger row, so a failed
# file leaves nothing behind and a re-run resumes at that file.
#
# Usage: CARBON_MIGRATE_DB_URL=postgresql://... scripts/carbon-migrate.sh [--dry-run]
# The URL is read from the environment only and never printed.
set -euo pipefail

: "${CARBON_MIGRATE_DB_URL:?set CARBON_MIGRATE_DB_URL}"
dir="$(cd "$(dirname "$0")/../packages/database/supabase/migrations" && pwd)"
dry=0
[[ "${1:-}" == "--dry-run" ]] && dry=1

q() { psql "$CARBON_MIGRATE_DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }

q -c "CREATE SCHEMA IF NOT EXISTS supabase_migrations;
      CREATE TABLE IF NOT EXISTS supabase_migrations.carbon_migrations (
        version text PRIMARY KEY,
        name text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );"

applied="$(q -c "SELECT version FROM supabase_migrations.carbon_migrations")"
total=0 done_count=0 ran=0
for f in "$dir"/*.sql; do
  total=$((total + 1))
  base="$(basename "$f" .sql)"
  version="${base%%_*}"
  if grep -qxF "$version" <<<"$applied"; then
    done_count=$((done_count + 1))
    continue
  fi
  if ((dry)); then
    echo "pending $base"
    continue
  fi
  name="${base#*_}"
  if ! q --single-transaction -f "$f" \
    -c "INSERT INTO supabase_migrations.carbon_migrations (version, name) VALUES ('${version}', '${name//\'/\'\'}')"; then
    echo "FAILED at $base (applied this run: $ran; already applied: $done_count; total: $total)" >&2
    exit 1
  fi
  ran=$((ran + 1))
  if ((ran % 100 == 0)); then echo "applied $ran (last: $base)"; fi
done
echo "done: applied $ran this run, $done_count already applied, $total files"
