#!/usr/bin/env bash
set -euo pipefail
umask 077

root=/opt/industrial-graduation
registry=industrial-graduation
services=(signer crypto backend agent web)

read -r requested
read -r protocol
[[ $requested =~ ^[0-9a-f]{40}$ && $protocol == source-v1 ]] || {
  echo "Invalid release request" >&2
  exit 2
}
exec 9>"$root/deploy.lock"
flock -w 600 9

branch_tip() {
  local tip
  tip=$(curl -H 'Cache-Control: no-cache' -fsS --retry 2 --connect-timeout 8 --max-time 15 \
    "https://api.github.com/repos/gaojingjie11/graduation/git/ref/heads/main?check=$(date +%s%N)" |
    python3 -c 'import json,sys; print(json.load(sys.stdin)["object"]["sha"])')
  [[ $tip =~ ^[0-9a-f]{40}$ ]]
  printf '%s\n' "$tip"
}

tip=$(branch_tip)
if [[ $tip != "$requested" ]]; then
  echo "Current main is $tip, requested $requested. Deployment skipped." >&2
  exit 1
fi

active=$(cat "$root/current" 2>/dev/null || true)
previous=$(cat "$root/previous" 2>/dev/null || true)
if [[ -n $active && ! $active =~ ^[0-9a-f]{40}$ ]]; then
  echo "Invalid current release marker" >&2
  exit 2
fi
[[ -s "$root/private/agent/models.local.yaml" ]] || {
  echo "Server model configuration is missing" >&2
  exit 1
}
available_kib=$(df -Pk "$root" /var/lib/docker | awk 'NR > 1 { if (!min || $4 < min) min = $4 } END { print min }')
if (( available_kib < 1572864 )); then
  echo "Release needs at least 1.5 GiB free on the project and container disks" >&2
  exit 1
fi

compose() {
  local release="$1"
  shift
  RELEASE="$release" docker compose --project-directory "$root" \
    --env-file "$root/releases/$release/images.env" \
    -f "$root/releases/$release/compose.yml" "$@"
}

release_dir="$root/releases/$requested"
mkdir -p "$release_dir"
stage=$(mktemp -d "$root/incoming.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
echo "Receiving source for $requested"
timeout 120 tar -xzf - --no-same-owner --no-same-permissions -C "$stage"
cd "$stage"
cp deploy/xiaomiserver/compose.yml "$release_dir/compose.yml"
candidate_images=()
for target in backend crypto agent web; do
  case "$target" in
    backend) inputs=(backend agent-service/knowledge/03-l2-furnace-flue-interlock.md) ;;
    crypto) inputs=(crypto-service/src crypto-service/pyproject.toml crypto-service/uv.lock) ;;
    agent) inputs=(agent-service/src agent-service/knowledge agent-service/package.json agent-service/package-lock.json agent-service/tsconfig.json) ;;
    web) inputs=(frontend deploy/xiaomiserver/gateway.inc) ;;
  esac
  digest=$(find "${inputs[@]}" .dockerignore deploy/xiaomiserver/Containerfile -type f -print0 |
    sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
  printf '%s\n' "$digest" > "$stage/$target.digest"
  image="$registry:$target-$requested"
  if [[ -n $active && -f "$root/releases/$active/$target.digest" ]] &&
     cmp -s "$stage/$target.digest" "$root/releases/$active/$target.digest"; then
    old=$(sed -n "s/^${target^^}_SHA=//p" "$root/releases/$active/images.env")
    if [[ $old =~ ^[0-9a-f]{40}$ ]] && docker image inspect "$registry:$target-$old" >/dev/null 2>&1; then
      echo "Reusing $target from $old"
      printf '%s_SHA=%s\n' "${target^^}" "$old" >> "$stage/images.env"
      continue
    fi
  fi
  echo "Building $target"
  docker buildx build --builder industrial-graduation --load --progress=plain \
    --label "org.opencontainers.image.revision=$requested" \
    -f deploy/xiaomiserver/Containerfile --target "$target" -t "$image" .
  candidate_images+=("$image")
  printf '%s_SHA=%s\n' "${target^^}" "$requested" >> "$stage/images.env"
done
cp "$stage/"*.digest "$stage/images.env" "$release_dir/"
cd "$root"
compose "$requested" config -q

tip=$(branch_tip)
if [[ $tip != "$requested" ]]; then
  echo "Skipping a commit superseded during build"
  if [[ $requested != "$active" && $requested != "$previous" ]]; then
    for image in "${candidate_images[@]}"; do docker image rm "$image" >/dev/null || true; done
    rm -rf -- "$root/releases/$requested"
  fi
  exit 0
fi

probe() {
  local base=http://127.0.0.1:18092 suffix
  for suffix in /healthz /agent /api/thesis/healthz /internal-agent-health; do
    curl -fsS --max-time 5 "$base$suffix" -o /dev/null || return 1
  done
  [[ $(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "$base/api/agent/status") == 401 ]]
}

activate() {
  local release="$1"
  compose "$release" up -d --pull never --wait --wait-timeout 160 postgres mongo minio redis signer || return 1
  compose "$release" up -d --pull never --wait --wait-timeout 95 crypto || return 1
  if [[ ! -f "$root/seeded" ]]; then
    compose "$release" run --no-deps --rm -T backend -seed-phase1b /opt/seed.md || return 1
    compose "$release" run --no-deps --rm -T agent node dist/export-manuals.js |
      compose "$release" run --no-deps --rm -T backend -publish-knowledge || return 1
    touch "$root/seeded" || return 1
  fi
  compose "$release" up -d --pull never --wait --wait-timeout 110 --remove-orphans || return 1
  probe
}

if ! activate "$requested"; then
  echo "Release was not activated. Service status follows." >&2
  compose "$requested" ps
  for service in "${services[@]}"; do
    compose "$requested" logs --tail 12 "$service" >&2 || true
  done
  if [[ -n $active && $active != "$requested" ]]; then
    echo "Restoring $active" >&2
    if ! activate "$active"; then
      echo "Rollback health check failed. Retaining both versions for diagnosis." >&2
      exit 1
    fi
    for image in "${candidate_images[@]}"; do
      [[ $requested == "$previous" ]] || docker image rm "$image" >/dev/null || true
    done
  elif [[ -z $active ]]; then
    compose "$requested" rm -sf "${services[@]}" || true
    for image in "${candidate_images[@]}"; do docker image rm "$image" >/dev/null || true; done
  fi
  exit 1
fi

if [[ $active != "$requested" ]]; then
  if [[ -n $active ]]; then
    printf '%s\n' "$active" > "$root/previous.tmp"
    mv "$root/previous.tmp" "$root/previous"
    previous=$active
  fi
  printf '%s\n' "$requested" > "$root/current.tmp"
  mv "$root/current.tmp" "$root/current"
fi

docker ps -a -q --filter label=com.docker.compose.project=industrial-graduation --filter status=exited \
  --filter label=com.docker.compose.oneoff=True |
  while read -r id; do docker rm "$id" >/dev/null || true; done
for target in web backend agent crypto; do
  keep=$(sed -n "s/^${target^^}_SHA=//p" "$root/releases/$requested/images.env")
  rollback=''
  if [[ -n $previous ]]; then
    rollback=$(sed -n "s/^${target^^}_SHA=//p" "$root/releases/$previous/images.env")
  fi
  docker image ls "$registry" --format '{{.Tag}}' |
    while read -r tag; do
      if [[ $tag =~ ^${target}-([0-9a-f]{40})$ ]] &&
         [[ ${BASH_REMATCH[1]} != "$keep" && ${BASH_REMATCH[1]} != "$rollback" ]]; then
        docker image rm "$registry:$tag" >/dev/null || true
      fi
    done
done
for directory in "$root"/releases/*; do
  tag=${directory##*/}
  if [[ $tag =~ ^[0-9a-f]{40}$ && $tag != "$requested" && $tag != "$previous" ]]; then
    rm -rf -- "$directory"
  fi
done
docker buildx prune --builder industrial-graduation --max-used-space 512MB --force
echo "Healthy on 127.0.0.1:18092, release $requested"
compose "$requested" ps
