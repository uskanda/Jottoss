#!/bin/sh
# テストのファイルを1つだけ、今いる木で動かす。変更の確認が、変更の前と後の木で使う（harness.conf）。
# その木には node_modules と web/out が無いので、PATH の先頭にある作業コピーの物へリンクを置く。
# 使い方: sh scripts/test-one.sh test/tags.test.ts
set -eu
file=$1
bin=$(dirname "$(command -v vitest)")
repo=$(cd "$bin/../.." && pwd)
for dir in node_modules web/node_modules web/out; do
  [ -e "$dir" ] || [ ! -e "$repo/$dir" ] || ln -s "$repo/$dir" "$dir"
done
case $file in
  test/*) exec vitest run "$file" ;;
  *) exec node --test "$file" ;;
esac
