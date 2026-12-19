.PHONY: verify typecheck test dev deploy

verify: typecheck test

typecheck:
	./node_modules/.bin/tsc -p .
	./node_modules/.bin/tsc -p cli

test:
	./node_modules/.bin/vitest run

dev:
	./node_modules/.bin/wrangler d1 migrations apply jottoss --local
	./node_modules/.bin/wrangler dev --local --var AUTH_MODE:off --var TAG_SUGGESTIONS:off --test-scheduled

deploy: verify
	./node_modules/.bin/wrangler d1 migrations apply jottoss --remote
	./node_modules/.bin/wrangler deploy
