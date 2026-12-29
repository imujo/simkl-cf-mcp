# Simkl MCP

Remote MCP server for Simkl on a Cloudflare Worker. The README explains the design; read it first.

- `src/index.ts`: OAuth provider and token refresh. `src/auth/`: consent page and Simkl sign-in. `src/simkl/`: API client and the cached library. `src/mcp/`: tools.
- The repository is public. No personal values in tracked files: account IDs, hostnames, KV IDs and Simkl credentials live in `infra/terraform.tfvars`, `infra/env.sh`, `infra/backend.hcl`, `.dev.vars` and the generated `wrangler.production.json`, all git-ignored.
- `infra/` owns every Cloudflare resource. Change resources, domains and settings there, never in the dashboard. `wrangler` only publishes code and sets secrets, with `--config wrangler.production.json`.
- `wrangler.json` is strict JSON because OpenTofu reads it to write the production config. Keep it free of comments.
- Simkl suspends apps that misuse its API (https://api.simkl.org/api-rules). Never call `/sync/all-items` outside `src/simkl/library.ts`, keep origin-bound requests sequential, batch writes, and send catalog lookups (`/movies/{id}`, `/tv/{id}`, `/anime/{id}`, data.simkl.in) without the token.
- Tests use made-up data and a fake Simkl (`test/fake-simkl.ts`); they never call the real API.
- Before finishing: `pnpm check` must pass, and `tofu fmt -check` in `infra/` if it changed.
