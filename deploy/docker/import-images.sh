#!/usr/bin/env bash
# Offline-safe: only docker load. Never pull / build / pip.
#
# Layout:
#   /home/agent/v2/agentscope-v02-overlay-images.tar
#   /home/agent/v2/docker/   ← run from here
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

resolve_archive() {
    if [[ $# -ge 1 && -n "${1:-}" ]]; then
        echo "$1"
        return
    fi
    local candidates=(
        "../agentscope-v02-overlay-images.tar"
        "../images/agentscope-v02-overlay-images.tar"
        "agentscope-v02-overlay-images.tar"
        "images/agentscope-v02-overlay-images.tar"
    )
    local c
    for c in "${candidates[@]}"; do
        if [[ -f "$c" ]]; then
            echo "$(cd "$(dirname "$c")" && pwd)/$(basename "$c")"
            return
        fi
    done
    return 1
}

# Under `set -o pipefail`, early-close of a pipe (grep -q / head / awk exit)
# makes `tar|…` return 141 (SIGPIPE). Read listing into a var instead.
is_oci_layout() {
    local listing
    listing="$(tar -tf "$1" 2>/dev/null || true)"
    [[ "$listing" == blobs/sha256/* || "$listing" == *$'\n'blobs/sha256/* ]]
}

is_legacy_docker_archive() {
    local listing
    listing="$(tar -tf "$1" 2>/dev/null || true)"
    [[ "$listing" == *layer.tar* || "$listing" == *manifest.json* ]]
}

is_bundle_of_legacies() {
    local listing
    listing="$(tar -tf "$1" 2>/dev/null || true)"
    [[ "$listing" == *.legacy.tar* ]]
}

# skopeo archives without an explicit dest tag load as untagged IDs.
# Always re-tag so compose keeps using local/agentscope-*:v0.2.
tag_for_legacy_file() {
    case "$(basename "$1")" in
        *web*) echo "${AGENTSCOPE_WEB_IMAGE:-local/agentscope-web:v0.2}" ;;
        *api*) echo "${AGENTSCOPE_API_IMAGE:-local/agentscope-api:v0.2}" ;;
        *) echo "" ;;
    esac
}

load_one() {
    local file="$1"
    local want_tag
    want_tag="$(tag_for_legacy_file "$file")"
    echo "  docker load -i $file"
    local out
    out="$(docker load -i "$file")"
    echo "$out"
    if [[ -n "$want_tag" ]]; then
        local id=""
        if echo "$out" | grep -q 'Loaded image ID:'; then
            id="$(echo "$out" | sed -n 's/.*Loaded image ID: *sha256:\([a-f0-9]*\).*/\1/p' | tail -n1)"
        elif echo "$out" | grep -q 'Loaded image:'; then
            # Already tagged inside the archive; still pin expected compose tag.
            local loaded
            loaded="$(echo "$out" | sed -n 's/.*Loaded image: *//p' | tail -n1)"
            if [[ -n "$loaded" && "$loaded" != "$want_tag" ]]; then
                docker tag "$loaded" "$want_tag"
                echo "  tagged ${loaded} -> ${want_tag}"
            fi
            return 0
        fi
        if [[ -n "$id" ]]; then
            docker tag "$id" "$want_tag"
            echo "  tagged ${id} -> ${want_tag}"
        fi
    fi
}

archive="$(resolve_archive "${1:-}" || true)"
if [[ -z "${archive:-}" || ! -f "$archive" ]]; then
    echo "Image archive not found." >&2
    echo "Expected: /home/agent/v2/agentscope-v02-overlay-images.tar" >&2
    exit 1
fi

echo "Using archive: ${archive}"

if [[ -f "${archive}.sha256" ]]; then
    echo "Checking SHA-256..."
    (
        cd "$(dirname "$archive")"
        sed -i 's/\r$//' "$(basename "${archive}.sha256")" 2>/dev/null || true
        sha256sum --check "$(basename "${archive}.sha256")"
    )
fi

echo "Loading images (offline, no registry)..."

if is_oci_layout "$archive"; then
    echo "ERROR: OCI format tar — older Docker cannot load it." >&2
    echo "Use the legacy bundle from export-images-v02.sh." >&2
    exit 1
fi

workdir="$(mktemp -d /tmp/agentscope-load.XXXXXX)"
cleanup() { rm -rf "$workdir"; }
trap cleanup EXIT

if is_bundle_of_legacies "$archive"; then
    echo "Detected multi-image legacy bundle."
    tar -xf "$archive" -C "$workdir"
    mapfile -t files < <(find "$workdir" -type f -name '*.legacy.tar' | sort)
    if [[ ${#files[@]} -eq 0 ]]; then
        echo "Bundle contained no .legacy.tar members." >&2
        exit 1
    fi
    for f in "${files[@]}"; do
        load_one "$f"
    done
elif is_legacy_docker_archive "$archive"; then
    echo "Detected classic docker-archive."
    load_one "$archive"
else
    echo "Unrecognized tar layout; trying docker load anyway..."
    load_one "$archive"
fi

echo "Loaded. Verify:"
docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' \
    | grep -E 'REPOSITORY|agentscope-api:v0.2|agentscope-web:v0.2' || true

echo
echo "Next:"
echo "  bash ./up-v02.sh"
echo "  # (auto: HOST_ROOT=../source, extract source/, start :18080 web + :18082 api)"
