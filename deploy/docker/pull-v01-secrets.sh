#!/usr/bin/env bash
# Read AGENTSCOPE_JWT_SECRET (and encryption key) from the live v0.1
# agentscope-api container and write them into .env.v02. Does not change v0.1.
# Also syncs V01_DOCKER_NETWORK (must be the stack network Redis lives on — not bridge).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

ENV_FILE="${1:-.env.v02}"

if [[ ! -f "$ENV_FILE" ]]; then
    if [[ -f .env.v02.example ]]; then
        cp .env.v02.example "$ENV_FILE"
        echo "Created ${ENV_FILE} from .env.v02.example"
    else
        echo "Missing ${ENV_FILE}" >&2
        exit 1
    fi
fi

# Collect matching container IDs without `… | awk-exit` (pipefail + SIGPIPE).
pick_cid() {
    local include_stopped="$1"
    local listing
    if [[ "${include_stopped}" == "1" ]]; then
        listing="$(docker ps -a --format '{{.ID}} {{.Names}}' 2>/dev/null || true)"
    else
        listing="$(docker ps --format '{{.ID}} {{.Names}}' 2>/dev/null || true)"
    fi
    printf '%s\n' "${listing}" | awk '
        tolower($0) ~ /agentscope-api/ && tolower($0) !~ /v2/ { print $1; exit }
    '
}

# Prefer a docker network that can reach Redis/SkillHub.
# Never pick bridge/host/none — that leaves v2 containers "without stack network".
pick_stack_network() {
    local cid="$1"
    local nets=""
    local n=""
    local preferred=""
    local fallback=""

    if [[ -n "${cid}" ]]; then
        nets="$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$cid" 2>/dev/null || true)"
    fi

    # Also consider running Redis (survives cutover when API is stopped).
    local redis_cid=""
    redis_cid="$(
        printf '%s\n' "$(docker ps --format '{{.ID}} {{.Names}}' 2>/dev/null || true)" \
            | awk 'tolower($0) ~ /redis/ && tolower($0) ~ /agentscope|stack/ { print $1; exit }'
    )"
    if [[ -z "${redis_cid}" ]]; then
        redis_cid="$(
            printf '%s\n' "$(docker ps --format '{{.ID}} {{.Names}}' 2>/dev/null || true)" \
                | awk 'tolower($0) ~ /(^|[^a-z])redis([^a-z]|$)/ { print $1; exit }'
        )"
    fi
    if [[ -n "${redis_cid}" ]]; then
        nets="${nets}"$'\n'"$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$redis_cid" 2>/dev/null || true)"
    fi

    # Last resort: any local network whose name looks like the stack.
    nets="${nets}"$'\n'"$(docker network ls --format '{{.Name}}' 2>/dev/null || true)"

    while IFS= read -r n; do
        [[ -z "${n}" ]] && continue
        case "${n}" in
            bridge|host|none|ingress) continue ;;
        esac
        case "$(printf '%s' "${n}" | tr '[:upper:]' '[:lower:]')" in
            *agentscope*|*stack*)
                preferred="${n}"
                break
                ;;
        esac
        if [[ -z "${fallback}" ]]; then
            fallback="${n}"
        fi
    done <<< "${nets}"

    if [[ -n "${preferred}" ]]; then
        printf '%s' "${preferred}"
    else
        printf '%s' "${fallback}"
    fi
}

cid="$(pick_cid 0)"
if [[ -z "${cid}" ]]; then
    cid="$(pick_cid 1)"
fi
if [[ -z "${cid}" ]]; then
    echo "No v0.1 agentscope-api container found; cannot pull JWT." >&2
    echo "Check: docker ps -a | grep agentscope-api" >&2
    exit 1
fi

cname="$(docker inspect -f '{{.Name}}' "$cid" | sed 's#^/##')"
echo "Pulling secrets from v0.1 container: ${cname} (${cid})"

env_dump="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$cid")"

# Avoid `… | head` under pipefail (SIGPIPE → exit 141).
jwt="$(printf '%s\n' "$env_dump" | sed -n 's/^AGENTSCOPE_JWT_SECRET=//p;T;q')"
enc="$(printf '%s\n' "$env_dump" | sed -n 's/^AGENTSCOPE_SECRET_ENCRYPTION_KEY=//p;T;q')"

if [[ -z "${jwt}" ]]; then
    echo "v0.1 container has no AGENTSCOPE_JWT_SECRET env var." >&2
    exit 1
fi

upsert() {
    local key="$1"
    local value="$2"
    local tmp
    tmp="$(mktemp)"
    if grep -qE "^${key}=" "$ENV_FILE"; then
        awk -v k="$key" -v v="$value" '
            BEGIN { done=0 }
            index($0, k "=") == 1 && !done { print k "=" v; done=1; next }
            { print }
            END { if (!done) print k "=" v }
        ' "$ENV_FILE" > "$tmp"
    else
        cat "$ENV_FILE" > "$tmp"
        printf '%s=%s\n' "$key" "$value" >> "$tmp"
    fi
    mv "$tmp" "$ENV_FILE"
}

upsert AGENTSCOPE_JWT_SECRET "$jwt"
if [[ -n "${enc}" ]]; then
    upsert AGENTSCOPE_SECRET_ENCRYPTION_KEY "$enc"
fi

net="$(pick_stack_network "$cid")"
if [[ -z "${net}" ]]; then
    echo "WARN: could not detect stack docker network; leave V01_DOCKER_NETWORK as-is." >&2
    echo "  Fix: docker network ls | grep -i agentscope" >&2
    echo "  Then set V01_DOCKER_NETWORK=<name> in ${ENV_FILE}" >&2
elif [[ "${net}" == "bridge" || "${net}" == "host" || "${net}" == "none" ]]; then
    echo "WARN: refusing to set V01_DOCKER_NETWORK=${net} (not a stack network)." >&2
else
    upsert V01_DOCKER_NETWORK "$net"
    echo "Set V01_DOCKER_NETWORK=${net}"
fi

echo "Synced AGENTSCOPE_JWT_SECRET into ${ENV_FILE}"
if [[ -n "${enc}" ]]; then
    echo "Synced AGENTSCOPE_SECRET_ENCRYPTION_KEY into ${ENV_FILE}"
fi
