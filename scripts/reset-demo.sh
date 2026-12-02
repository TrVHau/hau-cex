#!/usr/bin/env bash
# scripts/reset-demo.sh
# ─────────────────────────────────────────────────────────────
# Full demo reset: wipe DB data, re-seed, flush Redis.
# Usage: bash scripts/reset-demo.sh [--skip-redis]
# ─────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${PROJECT_ROOT}/apps/backend"

if [ -f "${PROJECT_ROOT}/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "${PROJECT_ROOT}/.env"
  set +a
fi

REDIS_URL="${REDIS_URL:-redis://localhost:6379}"
SKIP_REDIS=false

for arg in "$@"; do
  case "$arg" in
    --skip-redis) SKIP_REDIS=true ;;
  esac
done

redis_cli() {
  if command -v redis-cli >/dev/null 2>&1; then
    redis-cli -u "${REDIS_URL}" "$@" </dev/null
  else
    (cd "${PROJECT_ROOT}" && docker compose exec -T redis redis-cli "$@") </dev/null
  fi
}

delete_redis_pattern() {
  local pattern="$1"
  local label="${2:-}"
  local keys_str
  keys_str=$(redis_cli --scan --pattern "${pattern}" 2>/dev/null || true)
  if [ -z "${keys_str}" ]; then
    return 0
  fi
  local -a batch=()
  while IFS= read -r k; do
    k="${k%$'\r'}"
    [ -n "$k" ] && batch+=("$k")
  done <<< "${keys_str}"
  if [ "${#batch[@]}" -gt 0 ]; then
    redis_cli DEL "${batch[@]}" >/dev/null
    if [ -n "${label}" ]; then
      echo "      Deleted ${#batch[@]} ${label} key(s)"
    fi
  fi
}

echo "═══════════════════════════════════════════════════"
echo "  Hau CEX — Demo Reset"
echo "  $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "═══════════════════════════════════════════════════"
echo ""

ENGINE_STOPPED=false
if command -v docker >/dev/null 2>&1 && (cd "${PROJECT_ROOT}" && docker compose ps -q matching-engine backend-worker 2>/dev/null | grep -q .); then
  echo "[0/3] Pausing matching-engine & backend-worker during reset..."
  (cd "${PROJECT_ROOT}" && docker compose stop matching-engine backend-worker >/dev/null) || true
  ENGINE_STOPPED=true
fi

# ── 1. Reset DB ──────────────────────────────────────────────
echo "[1/3] Resetting database..."
cd "${BACKEND_DIR}"

./node_modules/.bin/prisma migrate deploy

# Re-seed
echo "      Seeding database..."
npx tsx prisma/seed.ts

echo "      ✅ Database reset complete"

# ── 2. Flush Redis ───────────────────────────────────────────
if [ "${SKIP_REDIS}" = false ]; then
  echo ""
  echo "[2/3] Flushing Redis streams and caches..."

  # Delete known stream & engine snapshot keys
  redis_cli DEL \
    stream:engine:commands \
    stream:engine:events \
    stream:market:events \
    stream:blockchain:events \
    stream:dead-letter \
    engine:snapshot:v1 \
    > /dev/null

  # Delete orderbook cache keys (pattern-based: both depth & seq keys)
  delete_redis_pattern "cache:orderbook:*" "orderbook cache"

  # Delete rate-limit keys
  delete_redis_pattern "rl:*"

  # Delete engine sequence keys
  delete_redis_pattern "seq:*"

  echo "      ✅ Redis flush complete"
else
  echo ""
  echo "[2/3] Skipping Redis flush (--skip-redis)"
fi

if [ "${ENGINE_STOPPED}" = true ]; then
  echo ""
  echo "      Restarting matching-engine & backend-worker..."
  (cd "${PROJECT_ROOT}" && docker compose up -d matching-engine backend-worker >/dev/null) || true
fi

# ── 3. Summary ───────────────────────────────────────────────
echo ""
echo "[3/3] Reset complete!"
echo ""
echo "  Test accounts (password: 123456):"
echo "    alice@haucex.com  — USDT: 7000 avail / 3000 locked | BTC: 0.5 avail"
echo "    bob@haucex.com    — USDT: 5000 avail / 1998 locked | BTC: 0.5 avail"
echo "    admin@haucex.com  — no wallets"
echo ""
echo "═══════════════════════════════════════════════════"
