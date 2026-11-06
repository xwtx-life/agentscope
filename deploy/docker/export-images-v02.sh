#!/usr/bin/env bash
# Build + export overlay images on a networked machine.
# No gateway image. Writes next to docker/:
#   deploy/agentscope-v02-overlay-images.tar   # web only by default (~60MB)
#   deploy/agentscope-v02-src.tar.gz           # unless SKIP_SRC=1
#
# API runtime code is host-mounted (src pack + restart) — do NOT put the API
# image in the overlay unless deps changed:
#   INCLUDE_API=1 ./export-images-v02.sh
#   SKIP_SRC=1 ./export-images-v02.sh          # web image only
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

include_api="${INCLUDE_API:-0}"
skip_src="${SKIP_SRC:-0}"

INCLUDE_API="${include_api}" ./build-v02.sh
if [[ "${skip_src}" != "1" ]]; then
    ./export-src-v02.sh
fi

deploy_dir="$(cd .. && pwd)"
archive_name="agentscope-v02-overlay-images.tar"
archive="${deploy_dir}/${archive_name}"
stage="$(mktemp -d /tmp/agentscope-export.XXXXXX)"
trap 'rm -rf "$stage"' EXIT

api="${AGENTSCOPE_API_IMAGE:-local/agentscope-api:v0.2}"
web="${AGENTSCOPE_WEB_IMAGE:-local/agentscope-web:v0.2}"

# Docker Desktop (containerd) OCI save breaks older hosts — use skopeo legacy.
# IMPORTANT: destination must include :repo/name:tag or RepoTags stay empty
# and `docker load` leaves local/agentscope-*:v0.2 pointing at the OLD image.
echo "Converting to legacy docker-archive (for older docker load)..."
members=()
if [[ "${include_api}" == "1" ]]; then
    docker run --rm \
        -v /var/run/docker.sock:/var/run/docker.sock \
        -v "${stage}:/out" \
        quay.io/skopeo/stable:latest \
        copy "docker-daemon:${api}" \
        "docker-archive:/out/agentscope-api-v02.legacy.tar:${api}"
    members+=(agentscope-api-v02.legacy.tar)
fi
docker run --rm \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "${stage}:/out" \
    quay.io/skopeo/stable:latest \
    copy "docker-daemon:${web}" \
    "docker-archive:/out/agentscope-web-v02.legacy.tar:${web}"
members+=(agentscope-web-v02.legacy.tar)

echo "Bundling into ${archive} (${members[*]})"
tar -cf "${archive}" -C "${stage}" "${members[@]}"
(
    cd "${deploy_dir}"
    sha256sum "${archive_name}" > "${archive_name}.sha256"
)

rm -f "./${archive_name}" "./${archive_name}.sha256" \
    "./images/${archive_name}" "./images/${archive_name}.sha256" 2>/dev/null || true

echo "Pack ready (same level as docker/):"
ls -lh "${archive}" "${archive}.sha256"
if [[ "${skip_src}" != "1" ]]; then
    ls -lh \
        "${deploy_dir}/agentscope-v02-src.tar.gz" \
        "${deploy_dir}/agentscope-v02-src.tar.gz.sha256"
fi
echo
echo "Copy to /home/agent/v2/ :"
echo "  agentscope-v02-overlay-images.tar(.sha256)   # web$( [[ "${include_api}" == "1" ]] && echo '+api' )"
if [[ "${skip_src}" != "1" ]]; then
    echo "  agentscope-v02-src.tar.gz(.sha256)           # API hot-reload"
fi
echo "  docker/"
echo "Then:"
echo "  cd /home/agent/v2/docker && bash ./import-images.sh && bash ./up-v02.sh"
echo "  # API code: extract src → restart agentscope-api-v2 (no API image reload)"
