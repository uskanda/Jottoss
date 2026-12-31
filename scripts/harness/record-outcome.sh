#!/bin/sh
# INV-13: append one line to the outcomes log: a timestamp, a check name, a kind from the closed list, and a count.
# Nothing else is written to the log: no prose, paths, or commands.
# Usage: record-outcome.sh CHECK KIND COUNT
# The log is .harness/outcomes.log at the top of the repository; OUTCOMES_LOG overrides the path.
set -eu

KINDS="no-test passes-before fails-after bad-exempt
weak-evidence test-amend no-red-commit checker-changed
exempt-refactor exempt-config exempt-generated exempt-ui-visual exempt-removal exempt-spike
verify-pass verify-fail"

if [ "$#" -ne 3 ]; then
  echo "usage: record-outcome.sh CHECK KIND COUNT" >&2
  exit 2
fi
check=$1 kind=$2 count=$3

case $check in
  '' | *[!a-z0-9-]*) echo "record-outcome: the check name must be lowercase letters, digits, and hyphens" >&2; exit 2 ;;
esac
known=no
for k in $KINDS; do
  [ "$k" = "$kind" ] && known=yes
done
if [ "$known" = no ]; then
  echo "record-outcome: $kind is not a kind in the closed list" >&2
  exit 2
fi
case $count in
  '' | *[!0-9]*) echo "record-outcome: the count must be a whole number" >&2; exit 2 ;;
esac

if [ -z "${OUTCOMES_LOG:-}" ]; then
  # A hook's environment names the hook's repository; the log belongs to the repository the check runs in.
  # shellcheck disable=SC2046
  unset $(git rev-parse --local-env-vars)
  top=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
  OUTCOMES_LOG="$top/.harness/outcomes.log"
  # The log's folder ignores itself, so a repository that has not listed it in .gitignore does not commit the log.
  mkdir -p "$top/.harness"
  [ -e "$top/.harness/.gitignore" ] || echo '*' >"$top/.harness/.gitignore"
fi
mkdir -p "$(dirname "$OUTCOMES_LOG")"
printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$check" "$kind" "$count" >>"$OUTCOMES_LOG"
