#!/usr/bin/env bash
# The scenario recorded into demo/kcsc-demo.gif: install from the repository, search a
# standard, and verify citations in AI-written text. Run it through demo/record.sh.
#
# KCSC_DEMO_MODE=live      runs the CLI against the KCSC OpenAPI (needs KCSC_API_KEY in the
#                          environment; the key is never printed).
# KCSC_DEMO_MODE=snapshot  replays KCSC responses recorded in demo/snapshot/ through the same
#                          CLI code, and says so on screen. Use it where KCSC is unreachable.
# KCSC_DEMO_MODE=auto      (default) live when KCSC_API_KEY is set, snapshot otherwise.
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_URL="${KCSC_DEMO_REPO:-https://github.com/timetreess/KCSC-MCP-CLI.git}"
MODE="${KCSC_DEMO_MODE:-auto}"
if [[ "$MODE" == "auto" ]]; then
  if [[ -n "${KCSC_API_KEY:-}" ]]; then MODE=live; else MODE=snapshot; fi
fi
export LANG=C.UTF-8 NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false

WORK="$(mktemp -d)"
trap 'rm -rf -- "$WORK"' EXIT
cd "$WORK"

kcsc-replay() { node "$DEMO_DIR/replay.mjs" "$@"; }

say() { printf '\033[38;5;245m# %s\033[0m\n' "$1"; sleep 0.6; }

run() {
  local command="$1" i
  printf '\033[1;32m$\033[0m '
  for ((i = 0; i < ${#command}; i++)); do
    printf '%s' "${command:i:1}"
    sleep 0.015
  done
  printf '\n'
  eval "$command"
  sleep "${2:-0.8}"
}

if [[ "$MODE" == "live" ]]; then
  KCSC="node dist/src/cli/index.js"
else
  KCSC="kcsc-replay"
fi

clear
say "1) 설치: npm 게시 전이라 저장소에서 빌드 (Node.js 20+)"
run "git clone -q $REPO_URL && cd KCSC-MCP-CLI"
run "npm ci --silent && npm run build --silent"
run "node dist/src/cli/index.js --version"

if [[ "$MODE" == "snapshot" ]]; then
  say "이 녹화 환경은 KCSC API에 접속할 수 없어, 아래 두 명령은"
  say "2026-12-18 실제 KCSC 응답 스냅샷을 같은 CLI 코드로 재생합니다 (demo/replay.mjs)"
fi

say "2) 주제로 기준 찾기"
run "$KCSC search \"가설흙막이\" --type KDS --limit 3" 2

say "3) AI가 쓴 문장의 기준 인용 검증: 하나는 진짜, 하나는 없는 코드"
run "$KCSC verify --text \"흙막이 근입깊이 안전율은 KDS 21 30 00 표 3.2-1을 따른다. 보일링 검토는 KDS 21 30 15 4.3에 따른다.\"" 4
