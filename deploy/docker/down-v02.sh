#!/usr/bin/env bash
# Stop v0.2 overlay (parallel or cutover). Never pass -v (shared volumes).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
chmod +x ./*.sh 2>/dev/null || true

if [[ -f .env.v02 ]]; then
    docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
        down --remove-orphans 2>/dev/null || true
    docker compose --env-file .env.v02 -f compose.v02-cutover.yml \
        down --remove-orphans 2>/dev/null || true
else
    docker compose -f compose.v02-parallel.yml down --remove-orphans 2>/dev/null || true
    docker compose -f compose.v02-cutover.yml down --remove-orphans 2>/dev/null || true
fi

for _filt in gateway-v2 agentscope-api-v2 agentscope-web-v2; do
    _ids="$(docker ps -aq --filter "name=${_filt}" 2>/dev/null || true)"
    if [[ -n "${_ids}" ]]; then
        # shellcheck disable=SC2086
        docker rm -f ${_ids} >/dev/null 2>&1 || true
    fi
done

echo "v0.2 overlay stopped (v0.1 volumes / SkillHub / Redis / Qdrant untouched)."
