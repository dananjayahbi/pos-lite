#!/usr/bin/env bash
# Build both Next.js artifacts inside WSL for the RuhunuWedagedara production server.
# Invoked by the ServerMind workflow node "local_build".
set -euo pipefail
export PATH="$HOME/node/bin:$PATH"

ROOT=/mnt/e/work_git_repos/pos-lite
BUILD="$HOME/build"
ART=/mnt/c/Users/Tuf/.ruhunuwedagedara/artifacts
ENVDIR=/mnt/c/Users/Tuf/.ruhunuwedagedara

mkdir -p "$BUILD" "$ART"
exec > >(tee "$ART/build.log") 2>&1
echo "build started $(date -u +%FT%TZ)"

sync_app() {
  local app=$1
  mkdir -p "$BUILD/$app"
  rsync -a --delete \
    --exclude node_modules --exclude .next --exclude .next-dev \
    --exclude test-results --exclude test-artifacts --exclude .git \
    --exclude .env --exclude .env.local \
    "$ROOT/$app/" "$BUILD/$app/"
}

build_app() {
  local app=$1
  cd "$BUILD/$app"
  rm -f .env .env.local .env.production .env.production.local

  # Skip install when node_modules matches the lockfile (routine builds stay offline).
  if [ ! -d node_modules ] || [ package.json -nt node_modules/.yarn-integrity ] || [ yarn.lock -nt node_modules/.yarn-integrity ]; then
    env -u NODE_ENV yarn install --frozen-lockfile --production=false --network-timeout 600000
  fi

  set -a
  . "$ENVDIR/$app.build.env"
  set +a

  # Capture Prisma's Unicode banner in a log so the ServerMind Windows runner
  # (cp1252 stdout decoder) does not abort this build node early.
  if [ "$app" = "erp" ]; then
    if ! npx prisma generate > "$ART/prisma-generate-$app.log" 2>&1; then
      echo "prisma generate failed; see $ART/prisma-generate-$app.log"
      tr -cd '\11\12\15\40-\176' < "$ART/prisma-generate-$app.log" | tail -80
      exit 1
    fi
    echo "Prisma client generated"
  fi

  NO_COLOR=1 NEXT_TELEMETRY_DISABLED=1 yarn build 2>&1 | tr -cd '\11\12\15\40-\176'

  local stage="$HOME/artifacts/$app"
  rm -rf "$stage"
  mkdir -p "$stage"
  cp -a .next/standalone/. "$stage/"
  mkdir -p "$stage/.next"
  cp -a .next/static "$stage/.next/static"
  if [ -d public ]; then cp -a public "$stage/public"; fi
  tar -czf "$ART/$app-release.tar.gz" -C "$stage" .
  echo "built $app -> $ART/$app-release.tar.gz"
}

sync_app erp
sync_app website
build_app erp
build_app website
echo "BUILD_ALL_OK"
