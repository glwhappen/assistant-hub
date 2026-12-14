#!/usr/bin/env bash
# 用途: 部署闸门 —— 检查全绿才构建并重启，否则拒绝发布。
# 用法: ./release.sh [--skip-checks]
# 依赖: node、systemd 服务 assistant-hub-site
set -euo pipefail
cd "$(dirname "$0")/web"
BASE="${BASE:-http://127.0.0.1:4300}"
# 跑检查时不要走代理，否则到自有域名的请求会被 7890 干扰（实测会 401 / 超时）
export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}"
export no_proxy="$NO_PROXY"

if [ "${1:-}" != "--skip-checks" ]; then
  echo "== 0/5 凭据不进仓库（secret）=="
  node scripts/secret-check.mjs
  echo "== 1/5 类型检查 + 构建 =="
  npm run build
  echo "== 2/5 行为（smoke）==";   SMOKE_URL="$BASE" node scripts/smoke.mjs
  echo "== 3/5 对话状态（states）=="; BASE="$BASE" node scripts/state-check.mjs
  echo "== 4/5 样式与路径（audit + e2e）=="
  BASE="$BASE" node scripts/style-audit.mjs
  BASE="$BASE" node scripts/e2e.mjs
  echo "== 5/5 交互与故障态（ux + guard）=="
  BASE="$BASE" node scripts/ux-check.mjs
  BASE="$BASE" node scripts/guard-check.mjs
fi
echo "== 重启服务 =="
systemctl restart assistant-hub-site
sleep 2
systemctl is-active assistant-hub-site
curl -s -o /dev/null -w "线上 / = %{http_code}\n" "$BASE/"
echo "OK"
