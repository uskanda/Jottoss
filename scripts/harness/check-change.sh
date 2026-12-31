#!/bin/sh
# Check that the change's tests catch the change: run them on the tree before the change and on the tree after it,
# in temporary clones, and restore tests loosened after the red commit. The working tree is never written.
# Findings need fixing; notes inform the owner. `report` mode never fails on findings; `enforce` fails on any.
# Usage: check-change.sh [repo-dir]
set -eu
# A hook's environment names the hook's repository (GIT_DIR and its relatives); drop it, so git looks at the paths given.
# shellcheck disable=SC2046
unset $(git rev-parse --local-env-vars)
root=$(cd "${1:-.}" && git rev-parse --show-toplevel)
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=scripts/harness-lib.sh
. "$here/harness-lib.sh"

NAME=check-change
EXEMPT_KINDS="refactor config generated ui-visual removal spike"
EXEMPT_LIST=$(echo "$EXEMPT_KINDS" | sed 's/ /, /g')

mode=$(conf mode report)
case $mode in
  report | enforce) ;;
  *) echo "$NAME: mode must be report or enforce, not $mode" >&2; exit 2 ;;
esac
tests_pat=$(conf tests 'test/* tests/*')
run_pat=$(conf run_tests "$tests_pat")
docs_pat=$(conf docs '*.md docs/*')
guarded_pat="$HARNESS_CONF $(conf guarded '')"
test_command=$(conf test_command sh)
test_path=$(conf test_path '')

base=$(base_commit)
if [ -z "$base" ]; then
  if [ "$mode" = enforce ] && base_expected; then
    echo "$NAME: the integration branch $(conf base_branch main) is not in this clone, so nothing was compared; fetch it (git fetch origin $(conf base_branch main))"
    exit 1
  fi
  echo "$NAME: no integration branch to compare with; nothing was compared"
  exit 0
fi
head=$(git -C "$root" rev-parse HEAD)
echo "$NAME: base $base"
if [ "$base" = "$head" ]; then
  echo "$NAME: no committed change"
  exit 0
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/uskn-change.XXXXXX")
trap 'rm -rf "$work"' EXIT INT TERM
: >"$work/findings"
: >"$work/notes"
# finding KIND DETAIL FIX: FIX is the next step, one line an agent can copy from (docs/guide.md「4. 検証」).
finding() { printf '%s\t%s\t%s\n' "$1" "${2:-(empty)}" "$3" >>"$work/findings"; }
note() { printf '%s\t%s\n' "$1" "$2" >>"$work/notes"; }

classify() {
  if matches "$1" "$tests_pat"; then echo test
  elif matches "$1" "$docs_pat"; then echo doc
  else echo code
  fi
}

# Paths are read one per line and printed as they are, so a path with spaces or non-ASCII letters stays whole.
g() { git -C "$root" -c core.quotePath=false "$@"; }
# paths_of COMMIT: the paths COMMIT changes.
paths_of() { g diff-tree --no-commit-id --name-only -r --no-renames "$1"; }

# The change: every path that differs between the base and HEAD.
g diff --name-status --no-renames "$base" "$head" >"$work/diff"
# Removing a test needs a test or an exemption, as changing code does; it does not count as changing the tests.
code_changed=no tests_changed=no test_removed=no
: >"$work/tests" ; : >"$work/added-code"
while IFS="$(printf '\t')" read -r status path; do
  kind=$(classify "$path")
  case $kind in
    code)
      code_changed=yes
      [ "$status" = A ] && printf '%s\n' "$path" >>"$work/added-code"
      ;;
    test)
      if [ "$status" = D ]; then
        test_removed=yes
      else
        tests_changed=yes
        printf '%s\n' "$path" >>"$work/tests"
      fi
      ;;
  esac
  if matches "$path" "$guarded_pat"; then note checker-changed "$path"; fi
done <"$work/diff"

if [ "$code_changed" = no ] && [ "$tests_changed" = no ] && [ "$test_removed" = no ]; then
  echo "$NAME: documents only; nothing to check"
  exit 0
fi

range="$base..$head"

# Test-Exempt: <kind>: <reason>
exempt=no
trailers "$range" Test-Exempt >"$work/exempts"
while read -r line; do
  kind=${line%%:*}
  reason=${line#*:}
  kind=$(printf '%s' "$kind" | tr -d ' ')
  reason=$(printf '%s' "$reason" | sed 's/^[[:space:]]*//')
  valid=no
  for k in $EXEMPT_KINDS; do [ "$k" = "$kind" ] && valid=yes; done
  if [ "$valid" = yes ] && [ "$line" != "$kind" ] && [ -n "$reason" ]; then
    exempt=yes
    printf '%s\n' "$kind" >>"$work/exempt-kinds"
  else
    finding bad-exempt "$line" \
      "rewrite that trailer as Test-Exempt: <kind>: <reason>, with <kind> one of $EXEMPT_LIST (the last commit: git commit --amend)"
  fi
done <"$work/exempts"

if [ "$tests_changed" = no ] && [ "$exempt" = no ]; then
  if [ "$code_changed" = yes ]; then
    finding no-test "the code changed and no test did" \
      "commit a test that fails on the base tree and passes now (git add <test> && git commit), or, if no test can show the change, add a trailer Test-Exempt: <kind>: <reason>, with <kind> one of $EXEMPT_LIST"
  else
    finding no-test "a test was removed and no test changed" \
      "if what the removed test covered still exists, change or add a test for it; otherwise add a trailer Test-Exempt: removal: <reason>"
  fi
fi

# The red commit: the last commit that changes only tests, before the first commit that changes code.
red=
for c in $(git -C "$root" rev-list --reverse --no-merges "$range"); do
  only_tests=yes any=no has_code=no
  paths_of "$c" >"$work/paths"
  while IFS= read -r path; do
    any=yes
    case $(classify "$path") in
      test) ;;
      code) has_code=yes; only_tests=no ;;
      *) only_tests=no ;;
    esac
  done <"$work/paths"
  [ "$has_code" = yes ] && break
  [ "$any" = yes ] && [ "$only_tests" = yes ] && red=$c
done

# Tests edited after the red commit by a commit carrying Test-Amend: keep their edited version. The commits are the
# change's own: once the integration branch is merged into the change, that branch's commits come after the red
# commit too, and they are left out.
: >"$work/amended"
if [ -n "$red" ]; then
  for c in $(git -C "$root" rev-list --no-merges "$red..$head" "^$base"); do
    if [ -n "$(trailers "$c^!" Test-Amend)" ]; then
      paths_of "$c" >"$work/paths"
      while IFS= read -r path; do
        if [ "$(classify "$path")" = test ]; then printf '%s\n' "$path" >>"$work/amended"; fi
      done <"$work/paths"
    fi
  done
  sort -u "$work/amended" -o "$work/amended"
  while IFS= read -r path; do note test-amend "$path"; done <"$work/amended"
elif [ "$code_changed" = yes ]; then
  note no-red-commit "the change has no commit that changes only tests before the code"
fi

# Build the trees in temporary clones. After: HEAD, with every test the change had touched by the red commit
# restored to its version there: a test loosened or removed later is run as the red commit left it.
# What the change had touched is counted from where the red commit left the integration branch. The base is later
# than that once the integration branch is merged into the change, and a test that only that branch changed since
# stays as the merge left it.
# Nor is a test restored that the base holds as the red commit left it. That is so once the branch's work was
# squashed into the integration branch and the branch goes on: the old red commit is still the change's, and what
# the branch has done to the test since is the change, not a loosening.
clone() {
  git clone -q --shared --no-checkout "$root" "$1"
  git -C "$1" -c advice.detachedHead=false checkout -q --detach "$2"
}
clone "$work/after" "$head"
if [ -n "$red" ]; then
  fork=$(git -C "$root" merge-base "$base" "$red" || true)
  g diff --name-only --no-renames "${fork:-$base}" "$red" >"$work/paths"
  g diff --name-only --no-renames "$base" "$red" >"$work/base-paths"
  while IFS= read -r path; do
    [ "$(classify "$path")" = test ] || continue
    grep -qxF -- "$path" "$work/base-paths" || continue
    grep -qxF -- "$path" "$work/amended" && continue
    git -C "$root" cat-file -e "$red:$path" 2>/dev/null || continue
    git -C "$work/after" checkout -q "$red" -- "$path"
    grep -qxF -- "$path" "$work/tests" || printf '%s\n' "$path" >>"$work/tests"
  done <"$work/paths"
fi
# Before: the base, with the change's tests as they stand in the after tree.
clone "$work/before" "$base"
while IFS= read -r path; do
  mkdir -p "$work/before/$(dirname "$path")"
  cp "$work/after/$path" "$work/before/$path"
done <"$work/tests"

# Tools a version manager keeps under the person's home are not found with an empty HOME. `test_path` is a command
# that prints the folders holding them, one per line; it runs once here, in the repository, with the person's HOME.
tools_path=
if [ -n "$test_path" ]; then
  if ! (cd "$root" && sh -c "$test_path") >"$work/path" 2>"$work/path.err"; then
    echo "$NAME: test_path failed: $test_path"
    sed 's/^/  | /' "$work/path.err"
    exit 2
  fi
  while IFS= read -r dir; do
    [ -n "$dir" ] && tools_path="$tools_path$dir:"
  done <"$work/path"
fi

# Tests run as scripts/run-tests.sh runs them: with an empty user layer (INV-10), and with a temporary folder of
# their own, removed with what they left there.
run_in() {
  rm -rf "${work:?}/home" "${work:?}/tmp"
  mkdir "$work/home" "$work/tmp"
  (cd "$1" && unset XDG_CONFIG_HOME CLAUDE_CONFIG_DIR && HOME="$work/home" TMPDIR="$work/tmp" PATH="$tools_path$PATH" sh -c "$test_command \"\$1\"" test "$2") >"$work/run.log" 2>&1
}
mentions_added_code() {
  while IFS= read -r code; do
    grep -qF -- "$code" "$1" && return 0
    grep -qF -- "$(basename "$code")" "$1" && return 0
  done <"$work/added-code"
  return 1
}

while IFS= read -r t; do
  matches "$t" "$run_pat" || continue
  if run_in "$work/after" "$t"; then
    after=pass
  else
    after=fail
    cp "$work/run.log" "$work/after.log"
  fi
  if run_in "$work/before" "$t"; then before=pass; else before=fail; fi
  if [ "$after" = fail ]; then
    finding fails-after "$t" \
      "the test fails on the change: read its output below and fix the code; to edit the test after its red commit, ask the owner first and add a trailer Test-Amend: <reason>"
    # Keep the end of the failing run, to print under the finding.
    tail -n 20 "$work/after.log" >"$work/tail.$(wc -l <"$work/findings" | tr -d ' ')"
  elif [ "$before" = pass ]; then
    finding passes-before "$t" \
      "the test passes on the base tree too, so it does not catch the change: make it check what the change does, so that it fails on the base tree"
  elif mentions_added_code "$work/after/$t"; then
    note weak-evidence "$t"
  fi
done <"$work/tests"

# Report, record the counts, and decide.
i=0
while IFS="$(printf '\t')" read -r kind detail fix; do
  i=$((i + 1))
  echo "finding $kind: $detail"
  echo "  fix: $fix"
  if [ -f "$work/tail.$i" ]; then sed 's/^/  | /' "$work/tail.$i"; fi
done <"$work/findings"
while IFS="$(printf '\t')" read -r kind detail; do echo "note $kind: $detail"; done <"$work/notes"
cut -f1 "$work/findings" "$work/notes" | sort | uniq -c | while read -r n kind; do
  sh "$here/record-outcome.sh" "$NAME" "$kind" "$n"
done
if [ -f "$work/exempt-kinds" ]; then
  sort "$work/exempt-kinds" | uniq -c | while read -r n kind; do
    sh "$here/record-outcome.sh" "$NAME" "exempt-$kind" "$n"
  done
fi

findings=$(wc -l <"$work/findings" | tr -d ' ')
echo "$NAME: $findings finding(s), mode $mode"
if [ "$mode" = enforce ] && [ "$findings" -gt 0 ]; then
  exit 1
fi
# A hint for the agent, not a finding or a note: whether a review ran is not visible here, so nothing is recorded.
if [ "$findings" -eq 0 ] && [ "$code_changed" = yes ]; then
  echo "next: if this change has had no review yet, run /code-review medium $(git -C "$root" rev-parse --short "$base")...HEAD once before the pull or merge request"
fi
exit 0
