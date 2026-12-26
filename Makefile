.PHONY: verify typecheck lint test cli-test extension-test extension web dev web-dev deploy

verify: typecheck lint web test cli-test extension-test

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

deploy: verify
	./node_modules/.bin/wrangler d1 migrations apply jottoss --remote
	./node_modules/.bin/wrangler deploy
