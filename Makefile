.PHONY: verify verify-checks verify-server android-check check-change typecheck lint test cli-test extension-test extension web dev web-dev deploy

# 検証の入口。成否を .harness/outcomes.log に1行残す（記録は git に入らない）。
verify:
	@if $(MAKE) verify-checks; then \
		sh scripts/harness/record-outcome.sh verify verify-pass 1; \
	else \
		sh scripts/harness/record-outcome.sh verify verify-fail 1; exit 1; \
	fi

verify-checks: verify-server android-check check-change

# Worker・PWA・CLI・Chrome 拡張の検査。本番に出す前にも、これを通す。
verify-server: typecheck lint web test cli-test extension-test

# Android の検査（単体テスト、Lint、ktlint）。Android SDK の無い環境では、飛ばしたことを1行出す。
android-check:
	@if [ -d "$${ANDROID_HOME:-}" ] || [ -f android/local.properties ]; then \
		$(MAKE) -C android check; \
	else \
		echo "android-check: Android SDK が無いので飛ばす（ANDROID_HOME で渡す）"; \
	fi

# 変更に付いたテストが、変更を捕まえているかの確認。今は報告だけで、指摘があっても失敗しない（harness.conf）。
check-change: web
	@sh scripts/harness/check-change.sh .

typecheck:
	./node_modules/.bin/tsc -p .
	./node_modules/.bin/tsc -p cli
	cd web && ./node_modules/.bin/tsc --noEmit

lint:
	cd web && ./node_modules/.bin/eslint .

# PWA を web/out に書き出す。Worker はこれを静的ファイルとして配る。
web:
	cd web && NEXT_TELEMETRY_DISABLED=1 ./node_modules/.bin/next build

test: web
	./node_modules/.bin/vitest run

# CLI のテストは Workers ではなく Node で動かす。
cli-test:
	node --test 'cli/*.test.ts'

extension-test:
	node --test 'extension/test/*.test.js'

# Chrome 拡張を、別の PC に渡せる zip にする。
extension:
	mkdir -p dist
	rm -f dist/jottoss-chrome.zip
	cd extension && zip -qrX ../dist/jottoss-chrome.zip app -x '*.DS_Store'

dev: web
	./node_modules/.bin/wrangler d1 migrations apply jottoss --local
	./node_modules/.bin/wrangler dev --local --var AUTH_MODE:off --var TAG_SUGGESTIONS:off --test-scheduled

# 画面を直しながら見るとき。make dev を別の端末で動かしたまま使う。/api は 8787 に送る。
web-dev:
	cd web && NEXT_TELEMETRY_DISABLED=1 API_ORIGIN=http://localhost:8787 ./node_modules/.bin/next dev

deploy: verify-server
	./node_modules/.bin/wrangler d1 migrations apply jottoss --remote
	./node_modules/.bin/wrangler deploy
