# shellcheck shell=sh disable=SC2154
# Shared helpers for the checks that look at a change: reading the settings file and finding the base commit.
# Source it after setting `root` to the repository's top directory.

HARNESS_CONF=harness.conf

# conf KEY DEFAULT: print the value of KEY in the settings file, or DEFAULT when the file or the key is missing.
conf() {
  _value=
  if [ -f "$root/$HARNESS_CONF" ]; then
    _value=$(awk -v k="$1" '
      /^[ \t]*(#|$)/ { next }
      {
        line = $0
        i = index(line, "=")
        if (i == 0) next
        key = substr(line, 1, i - 1); val = substr(line, i + 1)
        gsub(/^[ \t]+|[ \t]+$/, "", key); gsub(/^[ \t]+|[ \t]+$/, "", val)
        if (key == k) { print val; exit }
      }
    ' "$root/$HARNESS_CONF")
  fi
  if [ -n "$_value" ]; then printf '%s\n' "$_value"; else printf '%s\n' "$2"; fi
}

# matches PATH PATTERNS: succeed when PATH matches one of the space-separated glob patterns (`*` crosses `/`).
matches() {
  _path=$1
  set -f
  # shellcheck disable=SC2086
  set -- $2
  set +f
  for _pat in "$@"; do
    # shellcheck disable=SC2254
    case $_path in $_pat) return 0 ;; esac
  done
  return 1
}

# base_commit: print the commit the change starts from, or nothing when there is no integration branch to compare.
# On the integration branch itself, the remote tip is the base; elsewhere, the fork point with the integration branch.
base_commit() {
  _branch=$(conf base_branch main)
  _current=$(git -C "$root" symbolic-ref --quiet --short HEAD 2>/dev/null || true)
  if [ "$_current" = "$_branch" ]; then
    git -C "$root" rev-parse --verify --quiet "refs/remotes/origin/$_branch^{commit}" || true
    return 0
  fi
  for _ref in "refs/remotes/origin/$_branch" "refs/heads/$_branch"; do
    if git -C "$root" rev-parse --verify --quiet "$_ref^{commit}" >/dev/null; then
      git -C "$root" merge-base "$_ref" HEAD || true
      return 0
    fi
  done
}

# base_expected: succeed when a missing base means the integration branch was not fetched, not that there is none yet:
# the work is on another branch, or the clone has a remote named origin.
base_expected() {
  _branch=$(conf base_branch main)
  _current=$(git -C "$root" symbolic-ref --quiet --short HEAD 2>/dev/null || true)
  [ "$_current" != "$_branch" ] || git -C "$root" remote | grep -qx origin
}

# test_files TESTS-DIR: print the test files, one path per line, as seen from $root. With a settings file in a git
# work tree, they are the tracked and untracked files matching its `tests`; otherwise, every file under TESTS-DIR.
test_files() {
  if [ -f "$root/$HARNESS_CONF" ] && git -C "$root" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    _pat=$(conf tests 'test/* tests/*')
    git -C "$root" -c core.quotePath=false ls-files --cached --others --exclude-standard |
      while IFS= read -r _f; do
        if matches "$_f" "$_pat" && [ -f "$root/$_f" ]; then printf '%s\n' "$_f"; fi
      done
  elif [ -d "$1" ]; then
    find "$(cd "$1" && pwd)" -type f | sort
  fi
}

# TEST_NAME: the default of the settings key `test_name`: an extended regular expression that matches the whole
# line declaring a test; its first group is the test's name.
TEST_NAME='^[[:space:]]*it "(.*)".*$'

# test_names TESTS-DIR: print the name of every test in the test files.
test_names() {
  _re=$(conf test_name "$TEST_NAME" | sed 's|/|\\/|g')
  test_files "$1" | while IFS= read -r _f; do
    (cd "$root" && sed -nE "s/$_re/\\1/p" "$_f")
  done
}

# trailers RANGE KEY: print the values of the trailer KEY in the non-merge commits of RANGE, one per line.
trailers() {
  git -C "$root" log --no-merges --format='%(trailers:key='"$2"',valueonly,separator=%x0a)' "$1" | sed '/^$/d'
}
