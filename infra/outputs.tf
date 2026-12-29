output "mcp_url" {
  description = "Add this as a custom connector in Claude."
  value       = "https://${var.hostname}/mcp"
}

output "simkl_redirect_uri" {
  description = "Register this as the redirect URI of your Simkl app."
  value       = "https://${var.hostname}/callback"
}
