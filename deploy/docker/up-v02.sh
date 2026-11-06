#!/usr/bin/env bash
# Start v0.2 overlay only. Offline-safe: never pull/build/pip.
# No gateway — API and web publish host ports directly.
#
#   cd /home/agent/v2/docker && bash ./up-v02.sh
#
# Auto: strip CRLF, HOST_ROOT=../source, extract source/, detect LAN IP,
# rewrite CORS for WEB origin, pull JWT, start with force-recreate.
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
    if [[ -z "${ip}" ]]; then
        ip="$(ip -4 route get 1.1.1.1 2>/dev/null \
            | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
    fi
    # Prefer non-docker / non-loopback if hostname -I returned several.
    if [[ -z "${ip}" || "${ip}" == 172.* ]]; then
        ip="$(ip -4 -o addr show scope global 2>/dev/null \
            | awk '!/docker|br-|veth|virbr/ {print $4; exit}' \
            | cut -d/ -f1 || true)"
    fi
    echo "${ip}"
}

normalize_env() {
    sed -i 's/\r$//' .env.v02 2>/dev/null || true

    env_set AGENTSCOPE_HOST_ROOT ../source

    grep -qE '^WEB_HTTP_PORT=' .env.v02 || echo 'WEB_HTTP_PORT=18080' >> .env.v02
    grep -qE '^API_HTTP_PORT=' .env.v02 || echo 'API_HTTP_PORT=18082' >> .env.v02

    web_port="$(env_get WEB_HTTP_PORT)"
    api_port="$(env_get API_HTTP_PORT)"
    web_port="${web_port:-18080}"
    api_port="${api_port:-18082}"
    env_set WEB_HTTP_PORT "${web_port}"
    env_set API_HTTP_PORT "${api_port}"

    lan="$(env_get LAN_HOST)"
    if [[ -z "${lan}" || "${lan}" == "192.168.1.100" || "${lan}" == "<LAN>" || "${lan}" == "replace-me" ]]; then
        detected="$(detect_lan_ip)"
        if [[ -n "${detected}" ]]; then
            lan="${detected}"
            echo "Auto LAN_HOST=${lan}"
        else
            echo "WARN: could not detect LAN IP; set LAN_HOST in .env.v02" >&2
            lan="127.0.0.1"
        fi
    fi
    env_set LAN_HOST "${lan}"

    # WEB origin must be allowed (API is another port → CORS).
    cors_value="http://${lan}:${web_port},http://localhost:${web_port},http://127.0.0.1:${web_port}"
    env_set AGENTSCOPE_CORS_ORIGINS "${cors_value}"
    echo "CORS=${cors_value}"
}

# ---- .env.v02 ----
if [[ ! -f .env.v02 ]]; then
    cp .env.v02.example .env.v02
    echo "Created .env.v02 from .env.v02.example"
fi
normalize_env

# ---- source tree ----
# Backend is bind-mounted from host (NOT inside the API image).
# Prefer re-extracting agentscope-v02-src.tar.gz whenever the tar is present
# so `./up-v02.sh` always picks up a newly copied pack even if source/ exists.
# SKIP_REFRESH_SOURCE=1 keeps an existing tree (dev edits) and only extracts
# when source/ is missing.
src_root="$(cd .. && pwd)/source"
src_tar="$(cd .. && pwd)/agentscope-v02-src.tar.gz"
skip_refresh="${SKIP_REFRESH_SOURCE:-0}"

need_extract=0
if [[ -f "${src_tar}" ]]; then
    if [[ "${skip_refresh}" == "1" || "${skip_refresh}" == "true" || "${skip_refresh}" == "yes" ]]; then
        if [[ ! -f "${src_root}/examples/agent_service/main.py" \
           || ! -d "${src_root}/src/agentscope" ]]; then
            need_extract=1
        else
            echo "Host source OK: ${src_root} (SKIP_REFRESH_SOURCE=1; not re-extracting)"
        fi
    else
        need_extract=1
    fi
elif [[ ! -f "${src_root}/examples/agent_service/main.py" \
     || ! -d "${src_root}/src/agentscope" ]]; then
    echo "Missing backend source and tar:" >&2
    echo "  need ${src_root}/{src,examples/agent_service}" >&2
    echo "  or ${src_tar}" >&2
    exit 1
else
    echo "Host source OK: ${src_root} (no ${src_tar##*/}; using existing tree)"
fi

if [[ "${need_extract}" -eq 1 ]]; then
    echo "Extracting ${src_tar} → ${src_root}"
    rm -rf "${src_root}"
    mkdir -p "${src_root}"
    tar xzf "${src_tar}" -C "${src_root}"
    if [[ ! -f "${src_root}/examples/agent_service/main.py" ]]; then
        echo "Extract finished but main.py still missing under ${src_root}" >&2
        ls -la "${src_root}" >&2 || true
        exit 1
    fi
    echo "Host source ready: ${src_root}"
fi

# ---- images ----
required_images=(
    "local/agentscope-api:v0.2"
    "local/agentscope-web:v0.2"
)
missing=0
for img in "${required_images[@]}"; do
    if ! docker image inspect "$img" >/dev/null 2>&1; then
        echo "Missing local image: ${img}" >&2
        missing=1
    fi
done
if [[ "$missing" -ne 0 ]]; then
    echo "Import images first:  bash ./import-images.sh" >&2
    exit 1
fi

run_sh pull-v01-secrets.sh .env.v02
# Secrets rewrite may drop our keys / reintroduce CRLF — normalize again.
normalize_env

SKIP_PULL_V01_SECRETS=1 run_sh check-env-v02.sh

docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
    rm -sf gateway-v2 2>/dev/null || true
_ids="$(docker ps -aq --filter name=gateway-v2 2>/dev/null || true)"
if [[ -n "${_ids}" ]]; then
    # shellcheck disable=SC2086
    docker rm -f ${_ids} >/dev/null 2>&1 || true
fi

# Free :18080 / :18082 if still held by v0.1 gateway/api/web.
web_port="$(env_get WEB_HTTP_PORT)"; web_port="${web_port:-18080}"
api_port="$(env_get API_HTTP_PORT)"; api_port="${api_port:-18082}"
need_stop_v01=0
for port in "${web_port}" "${api_port}"; do
    holders="$(docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -E ":${port}->" || true)"
    if printf '%s\n' "${holders}" | grep -qiE 'gateway|agentscope-api|agentscope-web' \
        && ! printf '%s\n' "${holders}" | grep -qi 'v2'; then
        need_stop_v01=1
    fi
done
if [[ "${need_stop_v01}" -eq 1 ]]; then
    echo "Host ports still held by v0.1 — stopping v0.1 app first..."
    run_sh stop-v01-app.sh
fi

echo "Starting agentscope-stack-v02 (direct ports, no nginx gateway)..."
docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
    up -d --no-build --pull never --remove-orphans --force-recreate

# Ensure API is on the Redis/SkillHub network (never bridge-only).
net_now="$(env_get V01_DOCKER_NETWORK)"
net_now="${net_now:-agentscope-stack_default}"
api_cname="$(
    docker compose --env-file .env.v02 -f compose.v02-parallel.yml \
        ps -q agentscope-api-v2 2>/dev/null || true
)"
api_cname="$(printf '%s\n' "${api_cname}" | awk 'NF{print; exit}')"
if [[ -n "${api_cname}" ]]; then
    attached="$(docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{println $n}}{{end}}' "${api_cname}" 2>/dev/null || true)"
    if ! printf '%s\n' "${attached}" | grep -qx "${net_now}"; then
        echo "Connecting API to ${net_now}..."
        docker network connect "${net_now}" "${api_cname}" || true
    fi
    if ! docker exec "${api_cname}" getent hosts agentscope-redis >/dev/null 2>&1 \
        && ! docker exec "${api_cname}" python -c "import socket; socket.getaddrinfo('agentscope-redis',6379)" >/dev/null 2>&1; then
        echo "FATAL: cannot resolve agentscope-redis (V01_DOCKER_NETWORK=${net_now})." >&2
        echo "  docker network ls | grep -i agentscope" >&2
        echo "  bash ./pull-v01-secrets.sh && bash ./up-v02.sh" >&2
        exit 1
    fi
    echo "OK  stack network ${net_now} (agentscope-redis resolvable)"
fi

lan="$(env_get LAN_HOST)"
web_port="$(env_get WEB_HTTP_PORT)"
api_port="$(env_get API_HTTP_PORT)"
lan="${lan:-<LAN>}"
web_port="${web_port:-18080}"
api_port="${api_port:-18082}"

echo
echo "Web UI:  http://${lan}:${web_port}"
echo "API:     http://${lan}:${api_port}"
echo "Open WEB, setup server URL = API."
echo "Check:   curl -sS http://127.0.0.1:${api_port}/health"
