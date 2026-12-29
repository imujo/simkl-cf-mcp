import { OAuthError, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { defaultHandler } from "./auth/handler";
import { refreshTokens, SimklAuthError } from "./auth/simkl-oauth";
import type { Env, Props } from "./env";
import { READ, WRITE } from "./env";
import { mcpHandler } from "./mcp/handler";

const DAY = 24 * 60 * 60;

/**
 * Simkl access tokens last 7 days and refresh tokens 180 days from their last use. Ours are
 * shorter: clients refresh every hour, and when the Simkl token has less than a day left, that
 * refresh renews it too. Only one Simkl access token per grant works at a time.
 */
const RENEW_BEFORE_MS = DAY * 1000;

function provider(env: Env) {
  return new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpHandler,
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [READ, WRITE],
    requiredScopes: [READ],
    resourceMetadata: { resource: `${env.PUBLIC_URL}/mcp`, resource_name: "Simkl" },
    accessTokenTTL: 60 * 60,
    refreshTokenTTL: 90 * DAY,
    refreshTokenIdleTTL: 90 * DAY,
    async tokenExchangeCallback({ grantType, props, env }) {
      if (grantType !== "refresh_token") return;
      const current = props as Props;
      if (current.simkl.expiresAt - Date.now() > RENEW_BEFORE_MS) return;
      try {
        const { tokens } = await refreshTokens(env, current.simkl.refreshToken);
        return { newProps: { ...current, simkl: tokens } satisfies Props };
      } catch (error) {
        if (error instanceof SimklAuthError && error.kind === "revoked") {
          // The user disconnected the app on Simkl: end this grant so the client signs in again.
          throw new OAuthError("invalid_grant", { description: "Simkl access was revoked." });
        }
        throw new OAuthError("temporarily_unavailable", {
          description: "Simkl is unavailable. Try again shortly.",
          statusCode: 503,
        });
      }
    },
  });
}

let cached: { url: string; provider: OAuthProvider<Env> } | undefined;

export default {
  fetch(request, env, ctx) {
    if (!cached || cached.url !== env.PUBLIC_URL) {
      cached = { url: env.PUBLIC_URL, provider: provider(env) };
    }
    return cached.provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
