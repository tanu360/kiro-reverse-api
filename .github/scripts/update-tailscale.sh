#!/usr/bin/env bash
# Moves helper/kiro-tunnel to the newest stable Tailscale, then vets, tests and builds it for every
# release target. It prints "updated=<version>" to $GITHUB_OUTPUT when the files changed, and exits
# non-zero, with nothing committed, when the new version does not work.
set -euo pipefail

cd "$(dirname "$0")/../../helper/kiro-tunnel"

current="$(go list -m -f '{{.Version}}' tailscale.com)"
latest="$(go list -m -f '{{.Version}}' tailscale.com@latest)"
if [ "$current" = "$latest" ]; then
  echo "Tailscale $current is the latest."
  exit 0
fi
# Tailscale's odd minor versions are its unstable track.
minor="$(cut -d. -f2 <<<"$latest")"
if ((minor % 2)); then
  echo "Tailscale $latest is an unstable version; staying on $current."
  exit 0
fi

echo "Tailscale $current -> $latest"
go get "tailscale.com@$latest"
go mod tidy

# The Docker image builds the helper with the Go minor its go.mod asks for.
go_minor="$(awk '$1 == "go" { split($2, v, "."); print v[1] "." v[2]; exit }' go.mod)"
sed -i -E "s/golang:[0-9.]+-alpine AS tunnel/golang:$go_minor-alpine AS tunnel/" ../../Dockerfile

go vet ./...
go test ./...
for target in linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64; do
  echo "building for $target"
  GOOS="${target%/*}" GOARCH="${target#*/}" CGO_ENABLED=0 go build -trimpath -o /dev/null .
done

echo "updated=$latest" >>"${GITHUB_OUTPUT:-/dev/null}"
