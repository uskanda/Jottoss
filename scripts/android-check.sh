#!/bin/sh
# Android の検査（単体テスト、Lint、ktlint）を動かす。make verify から呼ぶ。
# 動かすのは、android/ を変えたときだけである。Android SDK の無い環境でも飛ばす。飛ばしたら、理由を1行出す。
# 使い方: sh scripts/android-check.sh [--always]
set -eu
cd "$(dirname "$0")/.."

# android/ に、統合先と分かれた後のコミットか、まだコミットしていない変更があるか。
# origin/main が無いときは比べられないので、変えたとみなす。
changed() {
  [ -z "$(git status --porcelain -- android)" ] || return 0
  base=$(git merge-base origin/main HEAD 2>/dev/null) || return 0
  ! git diff --quiet "$base" HEAD -- android
}

if [ "${1:-}" != --always ] && ! changed; then
  echo "android-check: android/ を変えていないので飛ばす"
  exit 0
fi

# シェルに設定が無ければ、いつもの置き場から探す。
if [ -z "${ANDROID_HOME:-}" ]; then
  for dir in /opt/homebrew/share/android-commandlinetools "$HOME/Library/Android/sdk"; do
    if [ -d "$dir" ]; then ANDROID_HOME=$dir; break; fi
  done
fi
if [ ! -d "${ANDROID_HOME:-}" ] && [ ! -f android/local.properties ]; then
  echo "android-check: Android SDK が無いので飛ばす。Android は検査していない（ANDROID_HOME で渡す）"
  exit 0
fi
if [ -n "${ANDROID_HOME:-}" ]; then export ANDROID_HOME; fi
if [ -z "${JAVA_HOME:-}" ] && command -v mise >/dev/null 2>&1; then
  if java=$(mise where java@temurin-17 2>/dev/null); then JAVA_HOME=$java; export JAVA_HOME; fi
fi

# macOS の JVM は TMPDIR を見ずに /var/folders へ書き、sandbox の中で止まる。一時フォルダーを渡す。
# 常駐の Gradle は起動したときの制限を引き継ぎ、後の実行を巻き込むので使わない。
JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Djava.io.tmpdir=${TMPDIR:-/tmp}"
export JAVA_TOOL_OPTIONS
exec make -C android check GRADLE="./gradlew --no-daemon"
