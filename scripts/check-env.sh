#!/bin/sh
# Prints which optional integrations are configured in .env (does not block the start).
cd "$(dirname "$0")/.." || exit 0
[ -f .env ] || exit 0

has() { grep -Eq "^$1=[^[:space:]]+" .env; }

missing=0
echo "------------------------------------------------------------"
echo " Hypertube configuration (.env)"
if has TMDB_API_KEY; then echo "  [ok] TMDB: ratings, posters, cast, popularity"; else echo "  [!!] TMDB_API_KEY missing: no ratings, no real posters, popularity by raw downloads"; missing=1; fi
providers=""
for p in FORTYTWO:42 GITHUB:GitHub GOOGLE:Google DISCORD:Discord GITLAB:GitLab; do
	key=${p%%:*}; name=${p##*:}
	if has "${key}_CLIENT_ID" && has "${key}_CLIENT_SECRET"; then providers="$providers $name"; fi
done
if [ -n "$providers" ]; then echo "  [ok] OAuth:$providers"; else echo "  [!!] No OAuth provider: the 42 / GitHub / Discord buttons will not be shown"; missing=1; fi
if has OPENSUBTITLES_API_KEY; then echo "  [ok] OpenSubtitles"; else echo "  [..] OPENSUBTITLES_API_KEY missing: only subtitles shipped with the videos"; fi
if [ "$missing" = 1 ]; then
	echo
	echo "  -> Copy the team's .env file to $(pwd)/.env (the file name starts with a dot),"
	echo "     then run: make re"
fi
echo "------------------------------------------------------------"
