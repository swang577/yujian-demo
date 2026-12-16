#!/usr/bin/env bash
# YuJian local demo: one command to install, fill and start the whole test copy on THIS computer.
#   ./demo/demo.sh setup   check this computer, start everything, add the sample data once
#   ./demo/demo.sh up      the same thing (safe to run as often as you like)
#   ./demo/demo.sh status  show what is running, the addresses and the sample accounts
#   ./demo/demo.sh down    stop what `up` started (data is kept)
#   ./demo/demo.sh seed    finish or retry the sample data only (never touches a database set up another way)
# Local only. Never run this on a server. Fake accounts, fake payments, fake texts.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
infra="$(cd "$here/.." && pwd)"
root="$(cd "$infra/.." && pwd)"
run="$here/.run"

# Ports. The defaults are right for almost everyone; override them to run beside something else.
export POSTGRES_PORT="${POSTGRES_PORT:-5432}"
export REDIS_PORT="${REDIS_PORT:-6379}"
export LOCALSTACK_PORT="${LOCALSTACK_PORT:-4566}"
export CHINA_MOCK_PORT="${CHINA_MOCK_PORT:-4600}"
export LLM_MOCK_PORT="${LLM_MOCK_PORT:-4700}"
export BACKEND_PORT="${BACKEND_PORT:-8080}"
PLAYER_PORT="${PLAYER_PORT:-3200}"
MERCHANT_PORT="${MERCHANT_PORT:-3100}"
ADMIN_PORT="${ADMIN_PORT:-3101}"
BACKEND_URL="http://localhost:$BACKEND_PORT"
MOCK_URL="http://127.0.0.1:$CHINA_MOCK_PORT"
pnpm_cmd=(pnpm)

say() { printf '\n%s\n' "$*"; }
stop_with() { printf '\nCannot continue: %s\n' "$1" >&2; shift; local line; for line in "$@"; do printf '  %s\n' "$line" >&2; done; exit 1; }

listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

compose() {
  (cd "$infra" && BACKEND_DIR="$root/backend" docker compose -f compose.yaml -f compose.build.yaml --profile mocks --profile apps "$@")
}

check_computer() {
  say "1/6  Checking this computer"
  command -v git >/dev/null 2>&1 || stop_with "git is not installed." "Mac: run  xcode-select --install  and try again."
  command -v curl >/dev/null 2>&1 || stop_with "curl is not installed."
  command -v lsof >/dev/null 2>&1 || stop_with "lsof is not installed." "It comes with macOS; on Linux install the package called lsof."
  command -v docker >/dev/null 2>&1 || stop_with "Docker is not installed." "Install Docker Desktop from https://www.docker.com/products/docker-desktop/ , open it once, then try again."
  docker info >/dev/null 2>&1 || stop_with "Docker is installed but not running." "Open the Docker Desktop app, wait until it says it is running, then try again."
  docker compose version >/dev/null 2>&1 || stop_with "This Docker has no 'docker compose'." "Update Docker Desktop to a current version."
  command -v node >/dev/null 2>&1 || stop_with "Node.js is not installed." "Install Node 22 or newer from https://nodejs.org , then try again."
  local major; major="$(node -p 'process.versions.node.split(".")[0]')"
  [[ "$major" -ge 22 ]] || stop_with "Node.js $major is too old; this needs 22 or newer." "Install the current LTS from https://nodejs.org , open a new terminal, then try again."
  if command -v pnpm >/dev/null 2>&1; then pnpm_cmd=(pnpm)
  elif command -v corepack >/dev/null 2>&1; then pnpm_cmd=(corepack pnpm); export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  else stop_with "Neither pnpm nor corepack is available." "Run  npm install -g corepack  and try again."
  fi
  echo "  git, Docker, Node $(node -v) and pnpm: ok"
}

fetch_code() {
  say "2/6  Code"
  local name
  for name in backend web; do
    [[ -d "$root/$name" ]] || stop_with "The $name folder is missing." "Download the whole repository again."
    echo "  $name is already here"
  done
}

env_line() { # env_line FILE KEY VALUE : add KEY=VALUE only if KEY is missing
  grep -q "^$2=" "$1" 2>/dev/null || echo "$2=$3" >> "$1"
}

env_set() { # env_set FILE KEY VALUE : KEY=VALUE, replacing an older value
  local kept; kept="$(grep -v "^$2=" "$1" || true)"
  printf '%s\n%s=%s\n' "$kept" "$2" "$3" > "$1"
}

prepare_env() {
  [[ -f "$infra/config/environments/local.env" ]] || cp "$infra/config/environments/local.env.example" "$infra/config/environments/local.env"
  local app name port f
  for app in player:"$PLAYER_PORT" merchant:"$MERCHANT_PORT" admin:"$ADMIN_PORT"; do
    name="${app%%:*}"; port="${app##*:}"; f="$root/web/apps/$name/.env"
    touch "$f"
    [[ -z "$(tail -c 1 "$f")" ]] || echo >> "$f"
    env_line "$f" PORT "$port"
    env_line "$f" APP_ENV local
    env_line "$f" BACKEND_URL "$BACKEND_URL"
    env_line "$f" CHINA_MOCK_URL "$MOCK_URL"
    env_line "$f" DEMO_LOGIN 1
  done
}

start_services() {
  say "3/6  Database, backend and mock services (the first time this builds for 5 to 10 minutes)"
  compose up -d --build --wait backend china-mock llm-mock ||
    stop_with "Docker could not start the services." "If the message above says a port is in use, another program has it (5432, 6379, 4566, 4600, 4700 or 8080)." "Backend log:  docker compose -f compose.yaml -f compose.build.yaml --profile apps logs backend   (run in $infra)"
}

apply_seed_env() { # the player site needs the ids of the sample venues on this computer
  [[ -f "$run/player.env" ]] || return 0
  local key value
  while IFS='=' read -r key value; do
    if [[ -n "$key" ]]; then env_set "$root/web/apps/player/.env" "$key" "$value"; fi
  done < "$run/player.env"
}

# The sample data is made once, and only in a database whose first admin this script created.
sample_data() {
  say "4/6  Sample data"
  mkdir -p "$run"
  local out
  if out="$(compose exec -T backend node dist/core/admin/bootstrap-cli.js --phone +8613900009999 2>&1)"; then
    # There was no admin at all, so this is a new database. Forget what an older one left in .run.
    local old
    for old in seeded admin-totp.secret seed-sessions.json seed-admin-session.json player.env; do rm -f -- "${run:?}/${old:?}"; done
    touch "$run/admin-created"
  elif [[ "$out" != *SUPER_ADMIN_EXISTS* ]]; then
    printf '%s\n' "$out" | tail -n 15 >&2
    stop_with "The first platform admin could not be created."
  fi
  if [[ -f "$run/seeded" ]]; then echo "  already there, nothing to do"; apply_seed_env; return; fi
  if [[ ! -f "$run/admin-created" ]]; then
    echo "  This database was set up another way (it already has its own admin). Leaving its data alone."
    return
  fi
  echo "  Adding venues, courts, coaches, classes, games, shop products and sample orders (a few minutes)..."
  SEED_API_URL="$BACKEND_URL" SEED_MOCK_URL="$MOCK_URL" SEED_STATE_DIR="$run" node "$root/web/scripts/seed-world.mjs" ||
    stop_with "The sample data did not finish. The reason is printed above." "It is safe to try again:  ./demo/demo.sh setup   (finished steps are skipped)"
  date > "$run/seeded"
  apply_seed_env
}

start_site() { # start_site NAME PORT
  local name="$1" port="$2"
  if listening "$port"; then echo "  $name: port $port is already serving, leaving it as it is"; return; fi
  (cd "$root/web/apps/$name" && nohup "${pnpm_cmd[@]}" exec next dev -H 127.0.0.1 -p "$port" > "$run/$name.log" 2>&1 & echo $! > "$run/$name.pid")
}

http_code() { curl -s -m 90 -o /dev/null -w '%{http_code}' "$1" || true; }

# The API route must be the FIRST thing each site compiles: if Next's dev server compiles a page first, the
# merchant site answers 500 to every API call until it is restarted. Signed out, a healthy route says 401.
wait_for_site() { # wait_for_site NAME PORT
  local i code=000
  for i in $(seq 40); do
    code="$(http_code "http://localhost:$2/api/bff/auth/me")"
    [[ "$code" != 000 ]] && break
    sleep 2
  done
  [[ "$code" == 401 || "$code" == 200 ]] ||
    stop_with "The $1 website started but its API route answers $code." "Stop and start it again:  ./demo/demo.sh down   then   ./demo/demo.sh up" "Its log:  $run/$1.log"
  [[ "$(http_code "http://localhost:$2/login")" == 200 ]] || stop_with "The $1 website did not come up." "Its log:  $run/$1.log"
  echo "  $1: ready"
}

start_sites() {
  say "5/6  Website packages"
  (cd "$root/web" && "${pnpm_cmd[@]}" install --frozen-lockfile) || stop_with "The website packages could not be installed." "Check the internet connection and try again."
  say "6/6  Websites"
  start_site player "$PLAYER_PORT"
  start_site merchant "$MERCHANT_PORT"
  start_site admin "$ADMIN_PORT"
  wait_for_site player "$PLAYER_PORT"
  wait_for_site merchant "$MERCHANT_PORT"
  wait_for_site admin "$ADMIN_PORT"
}

up() {
  check_computer
  fetch_code
  mkdir -p "$run"
  prepare_env
  start_services
  sample_data
  start_sites
  echo
  status
}

check() { # check LABEL URL
  local code; code="$(curl -s -m 30 -o /dev/null -w '%{http_code}' "$2" || true)"
  if [[ "$code" =~ ^(200|307)$ ]]; then echo "  ok      $1  $2"; else echo "  DOWN    $1  $2"; fi
}

status() {
  echo "Open in a browser on this computer:"
  check "Player website  " "http://localhost:$PLAYER_PORT/login"
  check "Merchant website" "http://localhost:$MERCHANT_PORT/login"
  check "Admin website   " "http://localhost:$ADMIN_PORT/login"
  check "Backend         " "$BACKEND_URL/health"
  check "Mock cashier    " "$MOCK_URL/health"
  cat <<TXT

Sign in with the 演示登录 / Demo sign-in buttons on each login page. No text message needed.
  Player   http://localhost:$PLAYER_PORT/login
    家庭球员       13900003201   child, court bookings, a fencing trial lesson
    第二个家庭     13900003202   class leave and make-up; can join or take over a court booking
    商城买家       13900006341   an exchanged pickup order and a refunded delivery
  Merchant http://localhost:$MERCHANT_PORT/login
    场馆老板       13900002222   courts, front desk, classes, reports
    击剑教练 韩征  13900003111   a coach's own schedule
  Admin    http://localhost:$ADMIN_PORT/login
    平台管理员                   orders, returns, stock, venue approvals, moderation
Payments open a mock cashier page. Press Pay. Nothing real is charged or sent.
TXT
}

kill_tree() { # kill_tree PID
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}

down() {
  local name
  for name in player merchant admin; do
    if [[ -f "$run/$name.pid" ]]; then
      kill_tree "$(cat "$run/$name.pid")"
      rm -f -- "${run:?}/${name:?}.pid"
    fi
  done
  compose stop backend china-mock llm-mock
  echo "Stopped. Data is kept. Run ./demo/demo.sh up to start again."
}

case "${1:-}" in
  setup|up) up ;;
  status) status ;;
  down) down ;;
  seed)
    check_computer
    fetch_code
    mkdir -p "$run"
    prepare_env
    start_services
    sample_data
    ;;
  *) sed -n 2,8p "$0"; exit 1 ;;
esac
