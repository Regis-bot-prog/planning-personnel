#!/usr/bin/env bash
# Démarre une base locale (migrations + jeu d'essai), PostgREST et le faux Supabase,
# pour essayer l'application sans compte Supabase. Arrêt : scripts/local-stack/stop.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
STATE=/tmp/planning-local; PORT=54330
export JWT_SECRET="local-only-secret-not-for-production-0123456789"
mkdir -p "$STATE"
if [ ! -x "$STATE/postgrest" ]; then
  curl -sSfL https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz | tar xJ -C "$STATE"
fi
rm -rf "$STATE/pg"; mkdir -p "$STATE/pg"
RUNAS=(); [ "$(id -u)" = 0 ] && { chown -R postgres "$STATE/pg"; RUNAS=(runuser -u postgres --); }
"${RUNAS[@]}" "$PGBIN/initdb" -D "$STATE/pg" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$STATE/pg" -o "-p $PORT -k /tmp" -l "$STATE/pg/log" -w start >/dev/null
PSQL=(psql -X -q -h /tmp -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$ROOT/supabase/tests/00_local_supabase_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f "$ROOT/supabase/tests/02_seed.sql"
# Assistant de direction (Centre-ville + Université) pour le parcours e2e.
"${PSQL[@]}" -c "insert into public.people (id, auth_user_id, full_name, role, home_site, managed_sites, weekly_base) values ('10000000-0000-0000-0000-000000000015','a0000000-0000-0000-0000-000000000015','Assistant Dir','assistant',1,'{1,3}',35)"
# Suivi des invitations : E1 s'est déjà connecté et a activé les alertes.
"${PSQL[@]}" -c "insert into auth.users (id, last_sign_in_at) values ('a0000000-0000-0000-0000-000000000011', '2026-12-13 18:30+01')"
"${PSQL[@]}" -c "insert into public.push_subscriptions (person_id, endpoint, p256dh, auth) values ('10000000-0000-0000-0000-000000000011', 'https://example.invalid/e1', 'x', 'x')"
# Heures sup. : E1 fait 40 h (base 35) la semaine du 8 février 2027.
"${PSQL[@]}" -c "insert into public.shifts (person_id, day, slot, kind, start_time, end_time, site_id) select '10000000-0000-0000-0000-000000000011', d::date, 1, 'continu', '09:00', '17:00', 1 from generate_series('2027-02-08'::date, '2027-02-12', '1 day') d"
cat > "$STATE/pgrst.conf" <<CONF
db-uri = "postgres://authenticator@/postgres?host=/tmp&port=$PORT"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$JWT_SECRET"
server-port = 3001
CONF
nohup "$STATE/postgrest" "$STATE/pgrst.conf" >"$STATE/pgrst.log" 2>&1 & echo $! >"$STATE/pgrst.pid"
nohup node "$ROOT/scripts/local-stack/proxy.mjs" >"$STATE/proxy.log" 2>&1 & echo $! >"$STATE/proxy.pid"
sleep 1
echo "Base locale prête. Dans web/ : VITE_SUPABASE_URL=http://localhost:54321 VITE_SUPABASE_ANON_KEY=local npm run dev"
