#!/usr/bin/env bash
# Lance un PostgreSQL 16 temporaire, applique les migrations et exécute les tests d'accès.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
DATA="$(mktemp -d)"; PORT="${PGPORT:-54329}"
RUNAS=(); [ "$(id -u)" = 0 ] && { chown -R postgres "$DATA"; RUNAS=(runuser -u postgres --); }
"${RUNAS[@]}" "$PGBIN/initdb" -D "$DATA" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp" -l "$DATA/log" -w start >/dev/null
trap '"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$DATA" -m fast stop >/dev/null; rm -rf "$DATA"' EXIT
PSQL=(psql -X -q -h /tmp -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$ROOT/supabase/tests/00_local_supabase_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f "$ROOT/supabase/tests/01_helpers.sql" -f "$ROOT/supabase/tests/02_seed.sql"
OUT="$("${PSQL[@]}" -t -f "$ROOT/supabase/tests/03_access_rules.sql" -f "$ROOT/supabase/tests/04_notifications.sql" -f "$ROOT/supabase/tests/05_second_site.sql" -f "$ROOT/supabase/tests/06_assistant.sql" -f "$ROOT/supabase/tests/07_view_as.sql" -f "$ROOT/supabase/tests/08_notify_invited.sql" -f "$ROOT/supabase/tests/09_unpublish.sql" -f "$ROOT/supabase/tests/10_revalidation.sql" -f "$ROOT/supabase/tests/11_team_status.sql" -f "$ROOT/supabase/tests/12_reject.sql" -f "$ROOT/supabase/tests/13_hide_gerant_edits.sql" -f "$ROOT/supabase/tests/14_week_cycle.sql" -f "$ROOT/supabase/tests/15_absence.sql" -f "$ROOT/supabase/tests/16_leave.sql" -f "$ROOT/supabase/tests/17_agenda.sql" -f "$ROOT/supabase/tests/18_week_editor.sql" -f "$ROOT/supabase/tests/19_base_history.sql" -f "$ROOT/supabase/tests/20_end_date.sql" 2>&1)" || true
echo "$OUT" | sed -e 's/^psql:[^ ]* NOTICE:  //' -e '/^ *$/d' | grep -v -E '^ *(\||$)' || true
PASS=$(grep -c 'PASS:' <<<"$OUT" || true); FAIL=$(grep -c -E 'FAIL:|ERROR:' <<<"$OUT" || true)
echo "== $PASS réussis, $FAIL échoués"
[ "$FAIL" = 0 ]
