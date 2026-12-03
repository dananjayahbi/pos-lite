#!/usr/bin/env bash
# Build one production artifact inside WSL.
# Usage: build-app.sh <erp|website>   (invoked by the ServerMind workflow nodes)
set -euo pipefail
APP="${1:?usage: build-app.sh <erp|website>}"
case "$APP" in
  erp|website) ;;
  *) echo "unknown app: $APP" >&2; exit 2 ;;
esac

export PATH="$HOME/node/bin:$PATH"
ROOT=/mnt/e/work_git_repos/pos-lite
BUILD="$HOME/build"
ART=/mnt/c/Users/Tuf/.ruhunuwedagedara/artifacts
ENVDIR=/mnt/c/Users/Tuf/.ruhunuwedagedara

mkdir -p "$BUILD/$APP" "$ART"
exec > >(tee "$ART/build-$APP.log") 2>&1
echo "build $APP started $(date -u +%FT%TZ)"

rsync -a --delete \
  --exclude node_modules --exclude .next --exclude .next-dev \
  --exclude test-results --exclude test-artifacts --exclude .git \
  --exclude .env --exclude .env.local \
  "$ROOT/$APP/" "$BUILD/$APP/"

cd "$BUILD/$APP"
rm -f .env .env.local .env.production .env.production.local

# Skip install when node_modules matches the lockfile (routine builds stay offline).
if [ ! -d node_modules ] || [ package.json -nt node_modules/.yarn-integrity ] || [ yarn.lock -nt node_modules/.yarn-integrity ]; then
  env -u NODE_ENV yarn install --frozen-lockfile --production=false --network-timeout 600000
fi

set -a
. "$ENVDIR/$APP.build.env"
set +a
yarn build

STAGE="$HOME/artifacts/$APP"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -a .next/standalone/. "$STAGE/"
mkdir -p "$STAGE/.next"
cp -a .next/static "$STAGE/.next/static"
if [ -d public ]; then cp -a public "$STAGE/public"; fi
tar -czf "$ART/$APP-release.tar.gz" -C "$STAGE" .
echo "BUILD_${APP}_OK -> $ART/$APP-release.tar.gz"
