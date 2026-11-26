#!/bin/sh
# Creates .env from .env.example with random secrets, if it does not exist yet.
set -e
cd "$(dirname "$0")/.."
if [ -f .env ]; then
	exit 0
fi
cp .env.example .env
JWT=$(openssl rand -hex 48)
PG=$(openssl rand -hex 16)
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${JWT}|" .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG}|" .env
echo ".env created from .env.example - fill in the API keys (TMDB, OAuth, OpenSubtitles)."
