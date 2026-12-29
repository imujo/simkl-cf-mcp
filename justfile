# Common commands. `just` lists them.
# Anything that talks to Cloudflare loads infra/env.sh first (see infra/env.sh.example).

set shell := ["bash", "-euo", "pipefail", "-c"]

env := "source infra/env.sh"
config := "--config wrangler.production.json"

default:
    @just --list

# Local server on http://localhost:8787 (needs .dev.vars)
dev:
    pnpm dev

# Biome, types and tests; must pass before a commit
check:
    pnpm check

# Fix formatting and lint
format:
    pnpm format

# Tests, with extra vitest arguments (e.g. `just test library`)
test *args:
    pnpm test {{args}}

# Publish the code, after the checks
deploy: check
    {{env}} && npx wrangler deploy {{config}}

# Set a Worker secret; the value is typed in (e.g. `just secret SIMKL_CLIENT_SECRET`)
secret name:
    {{env}} && npx wrangler secret put {{name}} {{config}}

# Live logs of the deployed Worker
logs:
    {{env}} && npx wrangler tail {{config}}

# First-time OpenTofu setup with the R2 state backend
init:
    {{env}} && cd infra && tofu init -backend-config=backend.hcl

# OpenTofu plan for infra/
plan:
    {{env}} && cd infra && tofu plan

# OpenTofu apply for infra/, after reviewing the plan
apply:
    {{env}} && cd infra && tofu apply
