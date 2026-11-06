#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

# Prefer whichever overlay is currently defined / running.
if docker ps --format '{{.Names}}' | grep -q 'gateway-v2'; then
    docker compose --env-file .env.v02 -f compose.v02-cutover.yml logs -f "${@}"
else
    docker compose --env-file .env.v02 -f compose.v02-parallel.yml logs -f "${@}"
fi
