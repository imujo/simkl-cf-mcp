# Simkl MCP on Cloudflare Workers

A remote [MCP](https://modelcontextprotocol.io) server for [Simkl](https://simkl.com), the movie, TV and anime tracker. Connect it to Claude (or any MCP client that supports remote servers with OAuth) and ask what you watched, how you rated it, and what to watch next. It can also rate titles, mark them watched and edit your lists.

You deploy your own copy: one Cloudflare Worker, two KV namespaces and your own Simkl app. Each person who connects signs in with their own Simkl account.

Not affiliated with Simkl.

## Tools

| Tool                            | What it does                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `get_library`                   | Your library, filtered by type, list, rating or name, sorted by last watched, rating, date added or title |
| `get_overview`                  | Counts, how you rate, top-rated, recently watched and currently watching titles                           |
| `search_titles`                 | Search Simkl's catalog; each result says whether it is in your library                                    |
| `get_title`                     | Details of a title, with Simkl users' recommendations and your own status and rating                      |
| `get_trending`                  | Simkl Trending today, this week or this month                                                             |
| `browse_genre`                  | Browse by genre, year or decade, and country                                                              |
| `get_stats`                     | Your watch statistics                                                                                     |
| `rate_titles`, `remove_ratings` | Rate titles 1 to 10, or clear ratings                                                                     |
| `mark_watched`                  | Record a movie, episodes, a season or a whole series as watched                                           |
| `set_status`                    | Move titles to plan to watch, watching, on hold, dropped or completed                                     |
| `remove_from_library`           | Remove titles and their history                                                                           |

The last five appear only if you allowed changes when connecting.

## How it works

- **Sign-in.** The Worker is an OAuth 2.1 authorization server for MCP clients, built on [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider). Clients register themselves (dynamic registration or Client ID Metadata Documents). You approve each client on a consent page, then sign in on Simkl ([AUTH V2](https://api.simkl.org/api-reference/auth-v2), with PKCE). Simkl's tokens are stored inside the grant, encrypted with a key that only the holder of a valid access token can derive.
- **Tokens.** Access tokens last an hour and refresh tokens 90 days from their last use. When Simkl's 7-day access token has less than a day left, the next refresh renews it too. If you disconnect the app on Simkl, the grant ends and the client asks you to sign in again.
- **Library cache.** Your library is pulled from Simkl once and kept in KV. Every read checks `/sync/activities` and fetches only what changed, as [Simkl's sync guide](https://api.simkl.org/guides/sync) requires. Catalog lookups go without your token, so Simkl serves them from its cache, free of your daily allowance.
- **Allowance.** Simkl gives each account a daily API allowance (500 requests on a free plan, 1,000 on PRO, 10,000 on VIP), shared by all the apps connected to it. A library read usually costs one request.

## Deploy

You need a Cloudflare account with a domain on it, [OpenTofu](https://opentofu.org) 1.10+, Node 24+, pnpm and optionally [just](https://github.com/casey/just).

Cloudflare resources are described in [`infra/`](infra) with OpenTofu. `wrangler` publishes only the code and sets the one secret.

### 1. Register a Simkl app

At [simkl.com/settings/developer](https://simkl.com/settings/developer/) create an app of type **Server apps & services**, with the redirect URI `https://<your hostname>/callback`. Add `http://localhost/callback` too if you want to run it locally. Note the client ID and secret.

### 2. Cloudflare API token

Create a token with these permissions:

- Account: Workers Scripts (Edit), Workers KV Storage (Edit), Workers R2 Storage (Edit, only for the state backend)
- Zone, for your domain: Workers Routes (Edit), DNS (Edit)

### 3. Configure

```sh
pnpm install
cp infra/env.sh.example infra/env.sh                   # where your token and passphrase come from
cp infra/terraform.tfvars.example infra/terraform.tfvars
cp infra/backend.hcl.example infra/backend.hcl
```

`env.sh` reads values from 1Password as an example; use whatever you keep secrets in. The state passphrase (16+ characters) encrypts OpenTofu's state before it leaves your machine. State goes to an R2 bucket you create once (`npx wrangler r2 bucket create simkl-mcp-tofu-state`); delete the `backend` block in `infra/versions.tf` to keep it on disk instead.

All of these files are ignored by git, as is `wrangler.production.json`, which OpenTofu writes with your account, hostname and namespace IDs.

### 4. Create, publish, connect

```sh
just init
source infra/env.sh && (cd infra && tofu apply -exclude=cloudflare_workers_custom_domain.mcp)
just deploy                       # the Worker needs code before it gets a domain
just secret SIMKL_CLIENT_SECRET   # paste your Simkl client secret
just apply                        # adds the custom domain
```

Then in Claude: Settings → Connectors → Add custom connector, with the address `https://<your hostname>/mcp`. In Claude Code: `claude mcp add --transport http simkl https://<your hostname>/mcp`, then `/mcp` to sign in.

### 5. Keep it to yourself (optional)

With `allowed_users` empty, anyone who finds the address can sign in with their own Simkl account, and their requests use your Simkl app. To allow only yourself, set `allowed_users = ["0"]`, run `just apply` and `just deploy`, and connect: the refusal page shows your Simkl account ID. Replace the `0` with it, and run both again.

## Develop

```sh
cp .dev.vars.example .dev.vars   # your Simkl client ID and secret
just dev                         # http://localhost:8787
claude mcp add --transport http simkl-local http://localhost:8787/mcp
```

`just check` runs Biome, the type checker and the tests. The tests run in workerd against a fake Simkl.

## What is stored

- `OAUTH_KV`: registered clients, grants and tokens. Tokens are stored as hashes; Simkl's tokens are encrypted inside the grant.
- `LIBRARY_KV`: each user's library as Simkl returns it (titles, lists, ratings, dates), unencrypted, deleted 60 days after the last read.

Whoever runs the Worker can read the library cache, so connect only to a server you or someone you trust runs.

## Simkl's API rules

This server follows [Simkl's API rules](https://api.simkl.org/api-rules): library reads are gated on `/sync/activities`, writes are batched, requests that reach Simkl's servers go one at a time, and every title links to its Simkl page. The API is free for non-commercial use.

## License

MIT
