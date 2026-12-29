# The Worker's frame, its address and its storage. Code and bindings are published by wrangler
# from the repository root, with the config this file writes; the Simkl client secret is set
# with `wrangler secret put`, so it never enters state.

resource "cloudflare_workers_kv_namespace" "oauth" {
  account_id = var.account_id
  title      = "${var.worker_name}-oauth"
}

resource "cloudflare_workers_kv_namespace" "library" {
  account_id = var.account_id
  title      = "${var.worker_name}-library"
}

resource "cloudflare_worker" "mcp" {
  account_id = var.account_id
  name       = var.worker_name

  # Only the custom domain: tokens are issued for that address alone.
  subdomain = {
    enabled          = false
    previews_enabled = false
  }

  # Request logs would contain whole URLs, and with them one-time sign-in codes.
  observability = {
    enabled = true
    logs = {
      enabled         = true
      invocation_logs = false
    }
  }
}

resource "cloudflare_workers_custom_domain" "mcp" {
  account_id = var.account_id
  zone_name  = var.zone_name
  hostname   = var.hostname
  service    = cloudflare_worker.mcp.name
}

# wrangler.json with this deployment's account, address and namespaces. Git ignores the result.
locals {
  base = jsondecode(file("${path.module}/../wrangler.json"))
  production = merge(local.base, {
    name       = cloudflare_worker.mcp.name
    account_id = var.account_id
    vars = merge(local.base.vars, {
      PUBLIC_URL      = "https://${var.hostname}"
      SIMKL_CLIENT_ID = var.simkl_client_id
      ALLOWED_USERS   = join(",", var.allowed_users)
    })
    kv_namespaces = [
      { binding = "OAUTH_KV", id = cloudflare_workers_kv_namespace.oauth.id },
      { binding = "LIBRARY_KV", id = cloudflare_workers_kv_namespace.library.id },
    ]
  })
}

resource "local_file" "wrangler" {
  filename        = "${path.module}/../wrangler.production.json"
  content         = "${jsonencode(local.production)}\n"
  file_permission = "0644"
}
