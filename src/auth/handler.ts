import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
} from "@cloudflare/workers-oauth-provider";
import type { Env, Props } from "../env";
import { READ, WRITE } from "../env";
import { Simkl } from "../simkl/client";
import { consentPage, errorPage, html, landingPage } from "./pages";
import { authorizeUrl, exchangeCode, revokeTokens, SimklAuthError } from "./simkl-oauth";

/**
 * Everything outside /mcp: the landing page and the sign-in. MCP clients register with this
 * Worker and get its tokens; the Worker signs the user in with Simkl and keeps Simkl's token in
 * the grant. Every client reaches Simkl through one Simkl app, so the user approves each client
 * here first (the "confused deputy" rule of the MCP spec), and only then goes to Simkl.
 */
export const defaultHandler = {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/" && request.method === "GET") return html(landingPage(env.PUBLIC_URL));
      if (pathname === "/authorize" && request.method === "GET")
        return await showConsent(request, env);
      if (pathname === "/authorize" && request.method === "POST") return await decide(request, env);
      if (pathname === "/callback" && request.method === "GET") return await callback(request, env);
      return new Response("Not found", { status: 404 });
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) {
        return Response.redirect(error.redirectTo, 302);
      }
      if (error instanceof AuthorizationError)
        return html(errorPage(error.description), { status: 400 });
      if (error instanceof CimdFetchError) {
        return html(errorPage("This app could not be verified."), { status: 400 });
      }
      throw error;
    }
  },
} satisfies ExportedHandler<Env>;

async function showConsent(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  // Before beginConsent, so a failed client lookup leaves nothing in KV.
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return html(consentPage(details, consent.handle, env.PUBLIC_URL), { headers: consent.headers });
}

async function decide(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "");
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }

  const write = form.get("write") === "1";
  const approved = await oauth.approveConsent(request, handle, {
    scope: write ? [READ, WRITE] : [READ],
  });
  const codeVerifier = randomString(48);
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { codeVerifier },
    headers: approved.headers,
  });
  headers.set(
    "Location",
    authorizeUrl(env, { state, codeChallenge: await s256(codeVerifier), write }),
  );
  return new Response(null, { status: 302, headers });
}

async function callback(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const params = new URL(request.url).searchParams;
  const {
    request: original,
    data,
    headers,
  } = await oauth.finishUpstream<{
    codeVerifier: string;
  }>(request);

  const code = params.get("code");
  if (params.get("error") || !code) {
    headers.set("Location", authorizationErrorRedirect(original, "access_denied"));
    return new Response(null, { status: 302, headers });
  }

  let result: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    result = await exchangeCode(env, code, data.codeVerifier);
  } catch (error) {
    if (!(error instanceof SimklAuthError)) throw error;
    return html(errorPage(error.message), { status: 502 });
  }

  const settings = await new Simkl(env.SIMKL_CLIENT_ID, result.tokens.accessToken).get<{
    user?: { name?: string };
    account?: { id?: number };
  }>("/users/settings");
  const userId = settings.account?.id;
  const username = settings.user?.name ?? "";
  if (!userId) return html(errorPage("Simkl did not say who signed in."), { status: 502 });

  if (!isAllowed(env, userId)) {
    await revokeTokens(env, result.tokens.refreshToken);
    return html(
      errorPage(
        `This server only lets its owner sign in. Your Simkl account ID is ${userId}; ` +
          "if this is your server, add it to allowed_users.",
      ),
      { status: 403, headers },
    );
  }

  // Simkl may grant less than asked for; the grant never claims more than Simkl allows.
  const scope = result.write && original.scope.includes(WRITE) ? [READ, WRITE] : [READ];
  const props: Props = { simkl: result.tokens, userId, username, scope };
  const { redirectTo } = await oauth.completeAuthorization({
    request: original,
    userId: String(userId),
    metadata: { username },
    scope,
    props,
  });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers });
}

/**
 * Only numeric account IDs: a Simkl username is a display name that anyone can change to match
 * someone else's.
 */
export function isAllowed(env: Env, userId: number): boolean {
  const allowed = env.ALLOWED_USERS.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return allowed.length === 0 || allowed.includes(String(userId));
}

function randomString(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
