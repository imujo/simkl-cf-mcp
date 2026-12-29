variable "state_passphrase" {
  description = "Encrypts state and saved plans. TF_VAR_state_passphrase."
  type        = string
  sensitive   = true
}

variable "account_id" {
  description = "Cloudflare account that runs the Worker."
  type        = string
}

variable "zone_name" {
  description = "A domain on the same account, such as example.com."
  type        = string
}

variable "hostname" {
  description = "Where the server is reached, on that domain, such as simkl.example.com."
  type        = string
}

variable "worker_name" {
  description = "Name of the Worker and the prefix of its KV namespaces."
  type        = string
  default     = "simkl-mcp"
}

variable "simkl_client_id" {
  description = "Client ID of your Simkl app (simkl.com/settings/developer). Not a secret."
  type        = string
}

variable "allowed_users" {
  description = "Numeric Simkl account IDs that may sign in. Empty lets any Simkl user sign in with their own account."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for id in var.allowed_users : can(regex("^[0-9]+$", id))])
    error_message = "Use numeric Simkl account IDs; usernames can be changed by anyone."
  }
}
