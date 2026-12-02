#!/usr/bin/env bash
native() { if command -v cygpath > /dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
ST="$(native "$(cd "$(dirname "$0")" && pwd)")"
RUN="$ST/../viewport-run.cjs"
GIT_CWD="${VP_GIT_CWD:-$ST/../..}"
OUT="$(native "${VP_SELFTEST_OUT:-${TMPDIR:-/tmp}/viewport-selftest}")"
rm -rf "$OUT"
mkdir -p "$OUT"
fails=0
only="${1:-}"
want() { [ -z "$only" ] || [ "$only" = "$1" ]; }

scenario() {
  local tag="$1" mode="$2" limit="$3" app="$4"
  want "$tag" || return 0
  shift 4
  local srv=""
  if [ "$mode" != "none" ]; then
    MODE="$mode" TAG="$tag" BLOCK_MS=7000 STATS_DIR="$OUT" node "$ST/fake-api.cjs" > "$OUT/log-$tag-server.txt" 2>&1 &
    srv=$!
    sleep 1
  fi
  local t0=$(date +%s)
  (cd "$GIT_CWD" && VP_OUT="$OUT/out-$tag" VP_SNAP="$OUT/snap" VP_HOLD_MS="${HOLD:-0}" timeout "$limit" node "$RUN" "$ST/selftest.config.cjs" --static "$ST/$app" "$@" > "$OUT/log-$tag.txt" 2>&1)
  local code=$?
  local t1=$(date +%s)
  [ -n "$srv" ] && kill "$srv" 2>/dev/null
  node "$ST/check.cjs" "$OUT" "$tag" "$code" "$((t1 - t0))" || fails=$((fails + 1))
}

scenario ok ok 120 app
scenario record ok 120 app --api record
scenario replay none 120 app --api replay
scenario partial ok 120 app --api record --only c1
scenario flaky flaky 150 app
scenario flakyimg flaky 150 app2
scenario recimg ok 120 app2 --api record
scenario replayimg none 120 app2 --api replay
scenario down down 150 app
HOLD=6000 scenario downimg down 150 app3

grid() {
  want grid || return 0
  MODE=ok TAG=grid WS=accept IMG_CACHE=1 STATS_DIR="$OUT" node "$ST/fake-api.cjs" > "$OUT/log-grid-server.txt" 2>&1 &
  local srv=$!
  sleep 1
  (cd "$GIT_CWD" && timeout 180 node "$ST/grid.cjs" "$OUT" grid 2>&1 | tee "$OUT/log-grid.txt"; exit "${PIPESTATUS[0]}") || fails=$((fails + 1))
  kill "$srv" 2>/dev/null
}
grid
echo "selftest: $fails failed, logs in $OUT"
exit $fails
