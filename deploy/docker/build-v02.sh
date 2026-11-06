#!/usr/bin/env bash
# Build v0.2 images on a networked machine with the full git repo.
# Offline LAN hosts should only import the exported tar — never run this.
#
# Default: web only (API code is host-mounted; rebuild API image only when
# Python/Node deps in the Dockerfile change).
#   INCLUDE_API=1 ./build-v02.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

root="$(cd ../.. && pwd)"
api_tag="${AGENTSCOPE_API_IMAGE:-local/agentscope-api:v0.2}"
web_tag="${AGENTSCOPE_WEB_IMAGE:-local/agentscope-web:v0.2}"
include_api="${INCLUDE_API:-0}"

if [[ "${include_api}" == "1" ]]; then
    echo "Building ${api_tag} ..."
    docker build -t "${api_tag}" -f agentscope-api.Dockerfile "${root}"
fi

echo "Building ${web_tag} ..."
docker build -t "${web_tag}" -f agentscope-web.Dockerfile "${root}"

echo "Built:"
docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' \
    | grep -E 'REPOSITORY|agentscope-api:v0.2|agentscope-web:v0.2' || true
