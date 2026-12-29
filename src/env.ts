import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  /** Where this Worker is reached, without a trailing slash, e.g. https://simkl.example.com */
  PUBLIC_URL: string;
  /** The Simkl app's client ID. Not a secret, but it belongs to whoever deploys. */
  SIMKL_CLIENT_ID: string;
  /** The Simkl app's client secret. Set with `wrangler secret put`. */
  SIMKL_CLIENT_SECRET: string;
  /**
   * Comma-separated numeric Simkl account IDs that may sign in. Empty lets any Simkl user sign
   * in, each with their own account.
   */
  ALLOWED_USERS: string;
  /** Grants, tokens and clients of the OAuth provider. */
  OAUTH_KV: KVNamespace;
  /** Each user's library, synced from Simkl. */
  LIBRARY_KV: KVNamespace;
  /** Set by the OAuth provider for the non-API handler. */
  OAUTH_PROVIDER: OAuthHelpers;
}

/** The scopes clients can be granted. They mirror Simkl's, and write implies read. */
export const READ = "media:read";
export const WRITE = "media:write";

/** What a grant carries. Encrypted at rest; only the holder of an access token can read it. */
export interface Props {
  simkl: SimklTokens;
  /** Numeric Simkl account ID. */
  userId: number;
  username: string;
  /** What the user approved: [READ] or [READ, WRITE]. */
  scope: string[];
}

export interface SimklTokens {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
}
