# Verify convention for the Android app: `make verify` in this directory. The root `make verify` covers the Worker
# and the PWA only, because the Android SDK is not installed everywhere they are built.
GRADLE ?= ./gradlew
TEXTLINT_CONFIG ?= $(HOME)/.local/share/uskn-harness/plugin/skills/japanese-writing/textlintrc.json
# The harness installs textlint here, with the node it runs on.
TEXTLINT_BIN ?= $(HOME)/.claude/uskn-harness/tools/bin
DOCS := README.md $(wildcard scripts/*/README.md) $(wildcard ../docs/android.md)

.PHONY: verify check scripts docs format

verify: check scripts docs

# Unit tests, Android Lint, and ktlint for every module, and the iOS compilation of `shared` (no Xcode needed).
# The iOS tests of `shared` link and run only where Xcode is installed.
check:
	$(GRADLE) check --console=plain

# Tests of the development tools under scripts/.
scripts:
	node --test scripts/webhook-sink/sink.test.mjs

# Japanese prose rules; skipped when textlint or the harness config is not installed.
docs:
	@export PATH="$(TEXTLINT_BIN):$$PATH"; if command -v textlint >/dev/null 2>&1 && [ -f "$(TEXTLINT_CONFIG)" ]; then \
		textlint --config "$(TEXTLINT_CONFIG)" --format compact $(DOCS); \
	else \
		echo "docs: textlint or $(TEXTLINT_CONFIG) not found, skipped"; \
	fi

format:
	$(GRADLE) ktlintFormat --console=plain
