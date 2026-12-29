import type { Env, SimklTokens } from "../env";
import { API, APP_NAME, APP_VERSION } from "../simkl/client";

/**
 * Simkl's AUTH V2 (https://api.simkl.org/api-reference/auth-v2): authorization code with PKCE.
 * This Worker is registered with Simkl as a server app, so it also sends its client secret.
 */

const AUTHORIZE = "https://simkl.com/oauth2/authorize";
const TOKEN = `${API}/oauth2/token`;
const REVOKE = `${API}/oauth2/revoke`;
const USER_AGENT = `${APP_NAME}/${APP_VERSION}`;

export const callbackUrl = (env: Env) => `${env.PUBLIC_URL}/callback`;

export function authorizeUrl(
  env: Env,
  { state, codeChallenge, write }: { state: string; codeChallenge: string; write: boolean },
): string {
  const url = new URL(AUTHORIZE);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", env.SIMKL_CLIENT_ID);
  url.searchParams.set("redirect_uri", callbackUrl(env));
  // Without an explicit scope Simkl grants read only.
  url.searchParams.set("scope", write ? "media:read media:write" : "media:read");
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  return url.toString();
}

export interface TokenResult {
  tokens: SimklTokens;
  /** Whether Simkl granted writes; it silently downgrades a malformed scope to read. */
  write: boolean;
}

/** Why a token request failed: `revoked` is final, `unavailable` is worth retrying later. */
export class SimklAuthError extends Error {
  constructor(
    readonly kind: "revoked" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "SimklAuthError";
  }
}

export function exchangeCode(env: Env, code: string, codeVerifier: string): Promise<TokenResult> {
  return tokenRequest(env, {
    grant_type: "authorization_code",
    code,
    code_verifier: codeVerifier,
    redirect_uri: callbackUrl(env),
  });
}

/**
 * Simkl returns the same refresh token with its 180-day window moved forward, and the previous
 * access token stops working at once.
 */
export function refreshTokens(env: Env, refreshToken: string): Promise<TokenResult> {
  return tokenRequest(env, { grant_type: "refresh_token", refresh_token: refreshToken });
}

/** Revoking either token of a pair ends the whole Simkl grant. Always answers 200. */
export async function revokeTokens(env: Env, token: string): Promise<void> {
  await fetch(REVOKE, {
    method: "POST",
    headers: formHeaders(),
    body: new URLSearchParams({
      token,
      client_id: env.SIMKL_CLIENT_ID,
      client_secret: env.SIMKL_CLIENT_SECRET,
    }),
  });
}

async function tokenRequest(env: Env, params: Record<string, string>): Promise<TokenResult> {
  let response: Response;
  try {
    response = await fetch(TOKEN, {
      method: "POST",
      headers: formHeaders(),
      body: new URLSearchParams({
        ...params,
        client_id: env.SIMKL_CLIENT_ID,
        client_secret: env.SIMKL_CLIENT_SECRET,
      }),
    });
  } catch (error) {
    throw new SimklAuthError("unavailable", `Simkl could not be reached: ${error}`);
  }
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.access_token || !data.refresh_token) {
    const reason = data.error_description ?? data.error ?? `HTTP ${response.status}`;
    // invalid_grant: the code was used or the user disconnected the app. invalid_client: the
    // app's credentials are wrong, which no retry will fix either.
    const final = response.status === 400 || response.status === 401;
    throw new SimklAuthError(final ? "revoked" : "unavailable", `Simkl refused: ${reason}`);
  }
  return {
    tokens: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + (data.expires_in ?? 604800) * 1000,
    },
    write: (data.scope ?? "").split(/\s+/).includes("media:write"),
  };
}

function formHeaders() {
  return {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
}
