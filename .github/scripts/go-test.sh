#!/usr/bin/env bash
# Vets the module and runs each of its Go tests exactly once.
#
# The tests share package globals (the config, the account pool), so they cannot run side by side in
# one process. Instead each package's test binary is built once and started many times, one process
# per CPU, each with its own slice of the test names. A new test needs no setup: the next run deals
# it in.
set -euo pipefail

slice=60
root=$PWD
work=$(mktemp -d)
# Every test opens a SQLite file of its own, and waiting for the disk to sync them took half the run.
fast=$work
[ -w /dev/shm ] && fast=$(mktemp -d /dev/shm/go-test.XXXXXX)
trap 'rm -rf "$work" "$fast"' EXIT
mkdir "$work/bin" "$work/names" "$work/log"

go vet ./... &
vet=$!
go test -c -o "$work/bin/" ./...

while read -r dir; do
  name=$(basename "$dir")
  [ -x "$work/bin/$name.test" ] || continue
  (cd "$dir" && "$work/bin/$name.test" -test.list '.*') |
    grep -E '^(Test|Fuzz|Example)' >"$work/names/all" || true
  total=$(wc -l <"$work/names/all")
  echo "$name $total" >>"$work/totals"
  awk -v n="$(((total + slice - 1) / slice))" -v out="$work/names/$name" \
    '{ print > (out "." (NR - 1) % n + 1) }' "$work/names/all"
  for file in "$work/names/$name".*; do
    [ -e "$file" ] && echo "$dir $name ${file##*.}"
  done
done < <(go list -f '{{.Dir}}' ./...) >"$work/slices"

run_slice() {
  read -r dir name part <<<"$1"
  log="$work/log/$name.$part"
  start=$SECONDS
  if (cd "$dir" && TMPDIR=$fast "$work/bin/$name.test" -test.timeout 5m \
    -test.run "^($(paste -sd '|' "$work/names/$name.$part"))\$") >"$log" 2>&1; then
    echo "ok    $name.$part  $((SECONDS - start))s"
    return
  fi
  echo "::group::FAIL  $name.$part"
  cat "$log"
  echo "::endgroup::"
  grep -E '^\s*--- FAIL|^panic:' "$log" | sed 's/^ */::error::/' || true
  return 1
}
export -f run_slice
export work fast

failed=0
# Descending, so proxy, by far the largest package, starts first.
sort -t ' ' -k2,2r "$work/slices" | xargs -P "$(nproc)" -d '\n' -n 1 bash -c 'run_slice "$1"' _ || failed=1
wait "$vet" || failed=1
awk '{ sum += $2 } END { print sum " tests" }' "$work/totals"
cd "$root"
exit "$failed"
