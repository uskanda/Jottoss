.PHONY: verify typecheck test dev

verify: typecheck test

typecheck:
	./node_modules/.bin/tsc -p .
	./node_modules/.bin/tsc -p cli

test:
	./node_modules/.bin/vitest run

dev:
	./node_modules/.bin/wrangler d1 migrations apply jottoss --local
	./node_modules/.bin/wrangler dev --var AUTH_MODE:off --test-scheduled
