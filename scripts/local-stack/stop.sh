#!/usr/bin/env bash
STATE=/tmp/planning-local
for p in pgrst proxy; do [ -f "$STATE/$p.pid" ] && kill "$(cat "$STATE/$p.pid")" 2>/dev/null; rm -f "$STATE/$p.pid"; done
RUNAS=(); [ "$(id -u)" = 0 ] && RUNAS=(runuser -u postgres --)
"${RUNAS[@]}" /usr/lib/postgresql/16/bin/pg_ctl -D "$STATE/pg" -m fast stop >/dev/null 2>&1 || true
