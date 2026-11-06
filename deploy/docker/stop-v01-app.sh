#!/usr/bin/env bash
# Stop v0.1 AgentScope app only (gateway / api / web).
# NEVER touches Redis / Qdrant / SkillHub / Postgres.
#
#   cd /home/agent/v2/docker && bash ./stop-v01-app.sh
#
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

echo "Stopping v0.1 AgentScope app (keep redis / qdrant / skillhub / postgres)..."

stopped=0
listing="$(docker ps --format '{{.ID}} {{.Names}}' 2>/dev/null || true)"

while IFS= read -r line; do
    [[ -z "${line}" ]] && continue
    id="${line%% *}"
    name="${line#* }"
    lower="$(printf '%s' "${name}" | tr '[:upper:]' '[:lower:]')"

    case "${lower}" in
        *v2*|*skillhub*|*redis*|*qdrant*|*postgres*) continue ;;
    esac

    # v0.1 compose names: agentscope-stack-gateway-1, ...-agentscope-api-1, ...-web-1
    case "${lower}" in
        *gateway*|*agentscope-api*|*agentscope-web*|*-api-1|*-web-1)
            # Avoid matching skillhub-* already skipped; also skip pure infra.
            case "${lower}" in
                *skillhub*) continue ;;
            esac
            echo "  stop+no-restart: ${name}"
            docker update --restart=no "${id}" >/dev/null 2>&1 || true
            docker stop "${id}" >/dev/null
            stopped=$((stopped + 1))
            ;;
    esac
done <<< "${listing}"

# Explicit targets from live host (extra safety if naming differs).
for name in \
    agentscope-stack-gateway-1 \
    agentscope-stack-agentscope-api-1 \
    agentscope-stack-agentscope-web-1
do
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "${name}"; then
        echo "  stop+no-restart: ${name}"
        docker update --restart=no "${name}" >/dev/null 2>&1 || true
        docker stop "${name}" >/dev/null
        stopped=$((stopped + 1))
    fi
done

if [[ "${stopped}" -eq 0 ]]; then
    echo "  (no running v0.1 gateway/api/web found)"
else
    echo "Stopped ${stopped} container(s)."
fi

echo
echo "Port check:"
for port in 18080 18082; do
    holders="$(docker ps --format '{{.ID}} {{.Names}} {{.Ports}}' 2>/dev/null | grep -E ":${port}->" || true)"
    if [[ -n "${holders}" ]]; then
        echo "  still on :${port}:"
        echo "  ${holders}"
    else
        echo "  :${port} free"
    fi
done

echo
echo "Shared infra still running (expected): redis / qdrant / skillhub / postgres"
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' \
    | grep -iE 'NAMES|redis|qdrant|skillhub|postgres' || true
