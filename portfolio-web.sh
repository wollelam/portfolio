#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
image=portfolio-cli-build:$(sha256sum "$repo/docker/cli-build/Dockerfile" | cut -c1-16)
port=${PP_WEB_PORT:-8088}
poll_seconds=${PP_WEB_POLL_SECONDS:-30}
state=${PP_WEB_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/portfolio-web}
rebuild=false
build_only=false
detached=false
file=
second_file=
demo=false

usage()
{
    printf 'Usage: %s [--rebuild] [--detach] [--demo | --file PATH [--second-file PATH]] [--port PORT]\n' "$(basename -- "$0")"
    printf '       %s --build\n' "$(basename -- "$0")"
    printf 'Runs a local, read-only dashboard. Defaults to synthetic demo data.\n'
}

while (($#)); do
    case "$1" in
        --rebuild) rebuild=true ;;
        --build) rebuild=true; build_only=true ;;
        --detach) detached=true ;;
        --demo) demo=true ;;
        --file) file=${2:?--file requires a path}; shift ;;
        --second-file) second_file=${2:?--second-file requires a path}; shift ;;
        --port) port=${2:?--port requires a number}; shift ;;
        --help|-h) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
    shift
done
if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || ((10#$port < 1 || 10#$port > 65535)); then
    printf 'Port must be between 1 and 65535.\n' >&2
    exit 2
fi
port=$((10#$port))
if [[ ! "$poll_seconds" =~ ^[0-9]{1,4}$ ]] || ((10#$poll_seconds < 1 || 10#$poll_seconds > 3600)); then
    printf 'PP_WEB_POLL_SECONDS must be between 1 and 3600.\n' >&2
    exit 2
fi
poll_seconds=$((10#$poll_seconds))
if [[ -n "$file" ]]; then
    if [[ "$demo" == true || ! -f "$file" ]]; then
        printf 'Use --demo or --file with an existing file.\n' >&2
        exit 2
    fi
    file=$(realpath -- "$file")
fi
if [[ -n "$second_file" ]]; then
    if [[ -z "$file" || ! -f "$second_file" ]]; then
        printf 'Use --second-file only with --file and an existing second portfolio file.\n' >&2
        exit 2
    fi
    second_file=$(realpath -- "$second_file")
    if [[ "$second_file" == "$file" ]]; then
        printf 'The second portfolio file must differ from the first.\n' >&2
        exit 2
    fi
fi
if ! command -v docker >/dev/null 2>&1; then
    printf 'Docker is required by this development launcher.\n' >&2
    exit 1
fi
if ! docker image inspect "$image" >/dev/null 2>&1; then
    printf 'Preparing the existing Java/Maven development image...\n'
    docker build -t "$image" "$repo/docker/cli-build"
fi
if ! docker volume inspect portfolio-cli-m2 >/dev/null 2>&1; then
    docker volume create portfolio-cli-m2 >/dev/null
fi
configuration="$repo/name.abuchen.portfolio.web.tests/target/work/configuration"
if [[ "$rebuild" == true || ! -f "$configuration/config.ini" ]]; then
    docker run --rm -v "$repo:/workspace" -v portfolio-cli-m2:/root/.m2 -w /workspace "$image" \
        mvn -B -f portfolio-app/pom.xml -Plocal-dev \
        -pl :portfolio-target-definition,:name.abuchen.portfolio.pdfbox1,:name.abuchen.portfolio.pdfbox3,:name.abuchen.portfolio,:name.abuchen.portfolio.web,:name.abuchen.portfolio.web.tests \
        -am verify
fi
if [[ "$build_only" == true ]]; then
    exit 0
fi

mkdir -p -- "$state"
chmod 700 -- "$state"
state=$(realpath -- "$state")
arguments=(--demo)
mounts=()
if [[ -n "$file" ]]; then
    # A parent root can include a user-owned FUSE submount that Docker root cannot mount directly.
    file_root=$(realpath -- "${PP_WEB_FILE_ROOT:-$(dirname -- "$file")}")
    if [[ ! -d "$file_root" ]]; then
        printf 'PP_WEB_FILE_ROOT must be a directory.\n' >&2
        exit 2
    fi
    relative_file=$(realpath --relative-to="$file_root" -- "$file")
    if [[ "$relative_file" == .. || "$relative_file" == ../* || "$relative_file" == /* ]]; then
        printf 'Portfolio file must be inside PP_WEB_FILE_ROOT.\n' >&2
        exit 2
    fi
    mounts=(-v "$file_root:/portfolio-input:ro")
    arguments=(--file "/portfolio-input/$relative_file")
    if [[ -n "$second_file" ]]; then
        relative_second=$(realpath --relative-to="$file_root" -- "$second_file")
        if [[ "$relative_second" == .. || "$relative_second" == ../* || "$relative_second" == /* ]]; then
            printf 'Second portfolio file must be inside PP_WEB_FILE_ROOT.\n' >&2
            exit 2
        fi
        arguments+=(--second-file "/portfolio-input/$relative_second")
    fi
fi
if [[ "${PP_WEB_PRICE_UPDATES:-0}" == 1 ]]; then
    arguments+=(--price-updates-dir /web-state/price-updates)
fi
if [[ "${PP_WEB_LIVE_QUOTES:-0}" == 1 ]]; then
    arguments+=(--live-quotes-file /web-state/live-quotes/latest.json)
fi
quote_volume=${PP_WEB_LIVE_QUOTES_VOLUME:-}
if [[ -n "$quote_volume" ]]; then
    if [[ "${PP_WEB_LIVE_QUOTES:-0}" != 1 || ! "$quote_volume" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
        printf 'PP_WEB_LIVE_QUOTES_VOLUME requires live quotes and a valid Docker volume name.\n' >&2
        exit 2
    fi
    if [[ "$(docker volume inspect --format '{{ index .Options "type" }}' "$quote_volume" 2>/dev/null)" != tmpfs ]]; then
        printf 'PP_WEB_LIVE_QUOTES_VOLUME must name an existing tmpfs-backed Docker volume.\n' >&2
        exit 2
    fi
    mounts+=(--mount "type=volume,src=$quote_volume,dst=/web-state/live-quotes,readonly,volume-nocopy")
fi
run_options=(--rm)
if [[ "$detached" == true ]]; then
    run_options=(--detach --restart unless-stopped --name "${PP_WEB_CONTAINER_NAME:-portfolio-web}")
    printf 'Starting Portfolio Web at http://localhost:%s in container %s.\n' "$port" "${PP_WEB_CONTAINER_NAME:-portfolio-web}"
else
    printf 'Starting Portfolio Web at http://localhost:%s (Ctrl-C to stop).\n' "$port"
fi
exec docker run "${run_options[@]}" --init --user "$(id -u):$(id -g)" --entrypoint /bin/sh -p "127.0.0.1:$port:$port" \
    -v "$repo:/workspace:ro" -v portfolio-cli-m2:/maven:ro -v "$state:/web-state" \
    "${mounts[@]}" -e PP_WEB_PASSWORD -e PP_WEB_SECOND_PASSWORD -w /workspace "$image" -c '
        mkdir -p /web-state/configuration
        sed "s#/root/.m2/#/maven/#g" /workspace/name.abuchen.portfolio.web.tests/target/work/configuration/config.ini > /web-state/configuration/config.ini
        exec "$@"
    ' -- \
    java -Dosgi.clean=true -Duser.home=/web-state \
    -Dsun.net.client.defaultConnectTimeout=15000 -Dsun.net.client.defaultReadTimeout=30000 \
    -jar /maven/repository/p2/osgi/bundle/org.eclipse.equinox.launcher/1.8.0.v20260804-1928/org.eclipse.equinox.launcher-1.8.0.v20260804-1928.jar \
    -data /web-state/workspace \
    -configuration /web-state/configuration \
    -application name.abuchen.portfolio.web.application \
    --bind 0.0.0.0 --port "$port" --poll-seconds "$poll_seconds" --snapshot-dir /web-state/snapshots "${arguments[@]}"
