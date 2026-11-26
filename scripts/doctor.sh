#!/bin/sh
# Diagnoses the usual problems of a local Hypertube (missing .env, backend down, database password...).
cd "$(dirname "$0")/.." || exit 1
PORT=$(grep -E '^APP_PORT=' .env 2>/dev/null | cut -d= -f2 | tr -d ' ')
PORT=${PORT:-8080}

echo "============================================================"
echo " Hypertube doctor"
echo "============================================================"
if [ ! -f .env ]; then
	echo "[!!] No .env file: copy the team's .env to $(pwd)/.env (the name starts with a dot)"
else
	./scripts/check-env.sh
fi

if ! docker info >/dev/null 2>&1; then
	echo "[!!] Docker does not answer. At 42 (rootless Docker): systemctl --user restart docker"
	exit 1
fi

echo " Containers:"
docker compose ps --format '   {{.Service}}: {{.Status}}' 2>/dev/null || echo "   (none: run make)"

LOGS=$(docker compose logs backend --tail 200 2>/dev/null)
if echo "$LOGS" | grep -q -E 'password authentication failed|28P01'; then
	echo
	echo "[!!] The database was created with ANOTHER password than the one in .env"
	echo "     (make was run once before the team's .env was copied)."
	echo "     Fix: make clean && make      (resets the LOCAL database: local accounts are lost)"
fi
if echo "$LOGS" | grep -q 'ENOSPC'; then
	echo
	echo "[!!] Disk full. Free space on /goinfre (or run: make clean)."
fi

CODE=$(curl -s -o /tmp/.ht-doctor -w '%{http_code}' -m 5 "http://localhost:$PORT/web/auth/me" 2>/dev/null)
echo
if [ "$CODE" = "200" ] && grep -q '"ok":true' /tmp/.ht-doctor 2>/dev/null; then
	echo "[ok] The site answers on http://localhost:$PORT"
elif [ "$CODE" = "502" ] || [ "$CODE" = "504" ]; then
	echo "[!!] The web page is up but the backend does not answer (HTTP $CODE). Last backend logs:"
	echo "$LOGS" | tail -15
elif [ -z "$CODE" ] || [ "$CODE" = "000" ]; then
	echo "[!!] Nothing answers on http://localhost:$PORT: run make"
else
	echo "[??] http://localhost:$PORT/web/auth/me answered HTTP $CODE"
fi
rm -f /tmp/.ht-doctor

DOCKER_ROOT=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null)
[ -n "$DOCKER_ROOT" ] && df -h "$DOCKER_ROOT" | awk 'NR==2 {print " Docker disk: " $4 " free (" $6 ")"}'
echo "============================================================"
