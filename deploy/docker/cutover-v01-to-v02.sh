#!/usr/bin/env bash
# Stop v0.1 AgentScope app containers; start v0.2 with direct host ports.
# No nginx gateway.
#
#   :18080  →  agentscope-web-v2 (frontend)
#   :18082  →  agentscope-api-v2 (backend / setup URL)
#   :18081  →  SkillHub (was on v0.1 gateway; see note after cutover)
#
# NEVER stops Redis / Qdrant / SkillHub / Postgres. NEVER uses `down -v`.
#
#   cd /home/agent/v2/docker && bash ./cutover-v01-to-v02.sh
#
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
chmod +x ./*.sh 2>/dev/null || true

run_sh() { bash "./$1" "${@:2}"; }

env_get() {
    grep -E "^${1}=" .env.v02 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d '\r' || true
}

env_set() {
    local key="$1" val="$2"
    if grep -qE "^${key}=" .env.v02; then
        sed -i "s|^${key}=.*|${key}=${val}|" .env.v02
    else
        echo "${key}=${val}" >> .env.v02
    fi
}

detect_lan_ip() {
    local ip=""
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
    if [[ -z "${ip}" || "${ip}" == 172.* ]]; then
        ip="$(ip -4 -o addr show scope global 2>/dev/null \
            | awk '!/docker|br-|veth|virbr/ {print $4; exit}' \
            | cut -d/ -f1 || true)"
    fi
    echo "${ip}"
}

echo "=== 1/5  Prepare .env.v02 (pull JWT while v0.1 API still up) ==="
if [[ ! -f .env.v02 ]]; then
    cp .env.v02.example .env.v02
fi
sed -i 's/\r$//' .env.v02 2>/dev/null || true
env_set AGENTSCOPE_HOST_ROOT ../source
env_set WEB_HTTP_PORT 18080
env_set API_HTTP_PORT 18082

# Prefer live v0.1 secrets; if API already gone, keep existing .env values.
if ! run_sh pull-v01-secrets.sh .env.v02; then
    if [[ -z "$(env_get AGENTSCOPE_JWT_SECRET)" \
       || "$(env_get AGENTSCOPE_JWT_SECRET)" == replace-with-same-secret-as-v01 \
       || "$(env_get AGENTSCOPE_JWT_SECRET)" == build-time-placeholder-not-used-at-runtime ]]; then
        echo "FATAL: no JWT in .env.v02 and v0.1 API unavailable." >&2
        exit 1
    fi
    echo "WARN: pull-v01-secrets failed; using existing JWT in .env.v02"
fi

lan="$(env_get LAN_HOST)"
if [[ -z "${lan}" || "${lan}" == "192.168.1.100" || "${lan}" == "<LAN>" || "${lan}" == "replace-me" ]]; then
    lan="$(detect_lan_ip)"
    lan="${lan:-127.0.0.1}"
fi
env_set LAN_HOST "${lan}"
web_port="$(env_get WEB_HTTP_PORT)"
api_port="$(env_get API_HTTP_PORT)"
web_port="${web_port:-18080}"
api_port="${api_port:-18082}"
# CORS = browser page origin (WEB), not the API port.
cors="http://${lan}:${web_port},http://localhost:${web_port},http://127.0.0.1:${web_port}"
env_set AGENTSCOPE_CORS_ORIGINS "${cors}"
echo "CORS=${cors}"

src_root="$(cd .. && pwd)/source"
src_tar="$(cd .. && pwd)/agentscope-v02-src.tar.gz"
if [[ ! -f "${src_root}/examples/agent_service/main.py" ]]; then
    if [[ ! -f "${src_tar}" ]]; then
        echo "Missing ${src_root} and ${src_tar}" >&2
        exit 1
    fi
    echo "Extracting ${src_tar} → ${src_root}"
    rm -rf "${src_root}"
    mkdir -p "${src_root}"
    tar xzf "${src_tar}" -C "${src_root}"
fi

for img in local/agentscope-api:v0.2 local/agentscope-web:v0.2; do
    if ! docker image inspect "$img" >/dev/null 2>&1; then
        echo "Missing image ${img}; run: bash ./import-images.sh" >&2
        exit 1
    fi
done

echo
echo "=== 2/5  Stop v0.1 AgentScope app (keep Redis / Qdrant / SkillHub) ==="
run_sh stop-v01-app.sh

echo
echo "=== 3/5  Stop previous v0.2 overlay (if any) ==="
docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
    down --remove-orphans 2>/dev/null || true
docker compose --env-file .env.v02 -f compose.v02-cutover.yml \
    down --remove-orphans 2>/dev/null || true
# `docker rm -f` with zero IDs fails under pipefail — only rm when matched.
for _filt in gateway-v2 agentscope-api-v2 agentscope-web-v2; do
    _ids="$(docker ps -aq --filter "name=${_filt}" 2>/dev/null || true)"
    if [[ -n "${_ids}" ]]; then
        # shellcheck disable=SC2086
        docker rm -f ${_ids} >/dev/null 2>&1 || true
    fi
done

echo
echo "=== 4/5  Start v0.2 (direct ports, no nginx gateway) ==="
SKIP_PULL_V01_SECRETS=1 run_sh check-env-v02.sh

docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
    up -d --no-build --pull never --remove-orphans --force-recreate

echo
echo "=== 5/5  Smoke check ==="
sleep 2

net_now="$(env_get V01_DOCKER_NETWORK)"
net_now="${net_now:-agentscope-stack_default}"
api_cname="$(
    docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
        ps -q agentscope-api-v2 2>/dev/null || true
)"
api_cname="$(printf '%s\n' "${api_cname}" | awk 'NF{print; exit}')"
if [[ -n "${api_cname}" ]]; then
    attached="$(docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{println $n}}{{end}}' "${api_cname}" 2>/dev/null || true)"
    echo "API networks:"$'\n'"${attached:-  (none)}"
    if ! printf '%s\n' "${attached}" | grep -qx "${net_now}"; then
        echo "WARN: API not on ${net_now}; connecting..." >&2
        docker network connect "${net_now}" "${api_cname}" 2>/dev/null || true
    fi
    if docker exec "${api_cname}" getent hosts agentscope-redis >/dev/null 2>&1 \
        || docker exec "${api_cname}" python -c "import socket; socket.getaddrinfo('agentscope-redis',6379)" >/dev/null 2>&1; then
        echo "OK  DNS agentscope-redis on ${net_now}"
    else
        echo "FATAL: API cannot resolve agentscope-redis — wrong V01_DOCKER_NETWORK?" >&2
        echo "  docker network ls | grep -i agentscope" >&2
        echo "  bash ./pull-v01-secrets.sh && bash ./up-v02.sh" >&2
        exit 1
    fi
fi

if curl -fsS "http://127.0.0.1:${api_port}/health" >/dev/null; then
    echo "OK  API :${api_port}/health"
else
    echo "WARN: API not ready — docker compose -f compose.v02-parallel.yml logs" >&2
fi
if curl -fsS "http://127.0.0.1:${web_port}/nginx-health" >/dev/null; then
    echo "OK  WEB :${web_port}"
else
    echo "WARN: WEB :${web_port} not ready yet" >&2
fi

echo
echo "Cutover done (no nginx gateway)."
echo "  Frontend:         http://${lan}:${web_port}"
echo "  Backend / Setup:  http://${lan}:${api_port}"
echo
echo "Shared infra left running: redis / qdrant / skillhub-*."
echo "Note: stopping v0.1 gateway frees :18080 but also drops host :18081 for SkillHub UI."
echo "  SkillHub containers still run on the docker network; only the public :18081 mapping is gone."
echo "Rollback: ./down-v02.sh then start v0.1 gateway/api/web again."
