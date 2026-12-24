#!/bin/bash
# What has to pass before a merge: the same checks as .github/workflows/ci.yml.
# The browser tests run headless and muted.
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm test:e2e
