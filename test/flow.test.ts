import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { ACTIVITIES, fakeSimkl, LIBRARY } from "./fake-simkl";

// The whole path a client takes: register, consent, Simkl sign-in, token, MCP. Simkl is fake.

const ORIGIN = "https://simkl-mcp.example.com";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const API = "api.simkl.com";
const DAY_MS = 24 * 60 * 60 * 1000;

type Json = Record<string, unknown>;

async function send(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const request = new Request(`${ORIGIN}${path}`, init) as Request<
    unknown,
    IncomingRequestCfProperties
  >;
  const response = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

/** Cookies a response sets, as one Cookie header. */
function cookies(response: Response, previous = ""): string {
  const set = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
  return [previous, ...set].filter(Boolean).join("; ");
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function pkce() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

function simklAccount(userId: number, scope = "media:read media:write") {
  return fakeSimkl({
    [`POST ${API}/oauth2/token`]: (_, body) => {
      const form = body as Record<string, string>;
      if (form.client_secret !== "test-client-secret") return new Response("{}", { status: 401 });
      return {
        access_token: `simkl_at_${form.grant_type}`,
        refresh_token: "simkl_rt_test",
        token_type: "Bearer",
        expires_in: 604800,
        scope,
      };
    },
    [`POST ${API}/oauth2/revoke`]: () => ({}),
    [`GET ${API}/users/settings`]: () => ({ user: { name: "tester" }, account: { id: userId } }),
    [`GET ${API}/sync/activities`]: () => ACTIVITIES,
    [`GET ${API}/sync/all-items`]: () => LIBRARY,
    [`GET ${API}/movies/101`]: () => ({
      title: "Arrival",
      year: 2016,
      ids: { simkl: 101, slug: "arrival", imdb: "tt2543164" },
      genres: ["Drama", "Science Fiction"],
      runtime: 116,
      overview: "Linguist meets visitors.",
      users_recommendations: [
        {
          title: "Interstellar",
          year: 2014,
          type: "movie",
          ids: { simkl: 300, slug: "interstellar" },
        },
        { title: "Dune: Part Two", year: 2024, type: "movie", ids: { simkl: 102 } },
      ],
    }),
    [`POST ${API}/sync/ratings`]: (_, body) => ({
      added: {
        movies: 1,
        shows: 0,
        statuses: [{ request: body, response: { status: "completed" } }],
      },
      not_found: { movies: [], shows: [] },
    }),
  });
}

/** Goes through consent and Simkl's sign-in as a client would, up to Simkl's callback. */
async function signIn({ write = true, clientName = "Claude" } = {}) {
  const registered = await send("/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(registered.status).toBe(201);
  const { client_id } = (await registered.json()) as { client_id: string };

  const { verifier, challenge } = await pkce();
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "client-state",
    resource: `${ORIGIN}/mcp`,
  });
  const consent = await send(`/authorize?${query}`);
  expect(consent.status).toBe(200);
  const page = await consent.text();
  const handle = /name="handle" value="([^"]+)"/.exec(page)?.[1] ?? "";
  let jar = cookies(consent);

  const form = new URLSearchParams({ handle, decision: "approve" });
  if (write) form.set("write", "1");
  const approved = await send("/authorize", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: jar },
    body: form,
  });
  expect(approved.status).toBe(302);
  const toSimkl = new URL(approved.headers.get("Location") ?? "");
  jar = cookies(approved, jar);

  const back = await send(`/callback?code=simkl-code&state=${toSimkl.searchParams.get("state")}`, {
    headers: { Cookie: jar },
  });
  return { page, toSimkl, back, client_id, verifier };
}

/** Signs in and exchanges the code for tokens. */
async function connect(options: { write?: boolean; clientName?: string } = {}) {
  const { page, toSimkl, back, client_id, verifier } = await signIn(options);
  expect(back.status).toBe(302);
  const toClient = new URL(back.headers.get("Location") ?? "");

  const token = await send("/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: toClient.searchParams.get("code") ?? "",
      redirect_uri: REDIRECT,
      client_id,
      code_verifier: verifier,
      resource: `${ORIGIN}/mcp`,
    }),
  });
  const tokens = (await token.json()) as {
    access_token: string;
    refresh_token: string;
    scope: string;
  };
  return { page, toSimkl, toClient, tokens, client_id };
}

async function mcp(token: string, message: Json) {
  const response = await send("/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }),
  });
  const text = await response.text();
  return { status: response.status, body: JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text) };
}

async function callTool(token: string, name: string, args: Json = {}) {
  const { body } = await mcp(token, { method: "tools/call", params: { name, arguments: args } });
  const text = body.result.content[0].text as string;
  if (body.result.isError) throw new Error(text);
  return JSON.parse(text);
}

describe("sign-in", () => {
  it("asks for consent, escaping what the client chose to call itself", async () => {
    simklAccount(41);
    const { page } = await connect({ clientName: "<script>alert(1)</script>" });
    expect(page).not.toContain("<script>alert(1)");
    expect(page).toContain("&#60;script&#62;");
    expect(page).toContain("claude.ai");
  });

  it("sends the user to Simkl with PKCE and the scope they allowed", async () => {
    simklAccount(42);
    const { toSimkl } = await connect();
    expect(toSimkl.origin + toSimkl.pathname).toBe("https://simkl.com/oauth2/authorize");
    expect(toSimkl.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/callback`);
    expect(toSimkl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(toSimkl.searchParams.get("scope")).toBe("media:read media:write");

    simklAccount(42);
    const readOnly = await connect({ write: false });
    expect(readOnly.toSimkl.searchParams.get("scope")).toBe("media:read");
  });

  it("returns to the client with a code and issues tokens", async () => {
    simklAccount(43);
    const { toClient, tokens } = await connect();
    expect(toClient.origin + toClient.pathname).toBe(REDIRECT);
    expect(toClient.searchParams.get("state")).toBe("client-state");
    expect(tokens.access_token).toBeTruthy();
    expect(tokens.refresh_token).toBeTruthy();
    expect(tokens.scope).toBe("media:read media:write");
  });

  it("refuses accounts that are not on the allowlist", async () => {
    const original = env.ALLOWED_USERS;
    env.ALLOWED_USERS = "1, 2";
    try {
      const calls = simklAccount(44);
      const { back } = await signIn();
      expect(back.status).toBe(403);
      expect(await back.text()).toContain("Your Simkl account ID is 44");
      expect(calls.some((call) => call.url.pathname === "/oauth2/revoke")).toBe(true);
    } finally {
      env.ALLOWED_USERS = original;
    }
  });

  it("grants read only when Simkl does, even if changes were allowed", async () => {
    simklAccount(45, "media:read");
    const { tokens } = await connect();
    expect(tokens.scope).toBe("media:read");
  });
});

describe("mcp", () => {
  it("needs a token", async () => {
    const response = await send("/mcp", { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata");
  });

  it("lists write tools only when the user allowed changes", async () => {
    simklAccount(46);
    const writer = (await connect()).tokens.access_token;
    const reader = (await connect({ write: false })).tokens.access_token;
    const names = async (token: string) =>
      ((await mcp(token, { method: "tools/list" })).body.result.tools as { name: string }[]).map(
        (tool) => tool.name,
      );
    expect(await names(writer)).toContain("rate_titles");
    expect(await names(reader)).toContain("get_library");
    expect(await names(reader)).not.toContain("rate_titles");
  });

  it("reads the library and a title with the user's own ratings", async () => {
    const calls = simklAccount(47);
    const token = (await connect()).tokens.access_token;

    const library = await callTool(token, "get_library", { min_rating: 8, sort: "rating" });
    expect(library.items).toEqual([
      expect.objectContaining({
        title: "Arrival",
        my_rating: 9,
        url: "https://simkl.com/movies/101/arrival",
      }),
      expect.objectContaining({ title: "Severance", my_rating: 8, episodes: "4/10" }),
    ]);

    const title = await callTool(token, "get_title", { type: "movie", simkl_id: 101 });
    expect(title).toMatchObject({ title: "Arrival", in_library: true, my_rating: 9 });
    expect(title.recommendations).toEqual([
      expect.objectContaining({ title: "Interstellar", in_library: false }),
      expect.objectContaining({
        title: "Dune: Part Two",
        in_library: true,
        my_status: "plantowatch",
      }),
    ]);
    // Catalog lookups go without the token, so Simkl can serve them from its cache.
    const detail = calls.find((call) => call.url.pathname === "/movies/101");
    expect(detail?.authorized).toBe(false);
  });

  it("rates titles in one batched request", async () => {
    const calls = simklAccount(48);
    const token = (await connect()).tokens.access_token;
    const result = await callTool(token, "rate_titles", {
      items: [
        { type: "movie", imdb_id: "tt0816692", rating: 10 },
        { type: "anime", title: "Frieren", year: 2023, rating: 9 },
      ],
    });
    expect(result.resulting_status).toBeTruthy();
    const posts = calls.filter((call) => call.url.pathname === "/sync/ratings");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({
      movies: [{ ids: { imdb: "tt0816692" }, rating: 10 }],
      shows: [{ title: "Frieren", year: 2023, ids: {}, rating: 9 }],
    });
  });

  it("refreshes the Simkl token when it is about to expire", async () => {
    const calls = simklAccount(49);
    const { tokens, client_id } = await connect();
    const refresh = () =>
      send("/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id,
        }),
      });

    // A week left: our tokens refresh, Simkl's stay.
    expect((await refresh()).status).toBe(200);
    const simklRefreshes = () =>
      calls.filter((call) => (call.body as Json | undefined)?.grant_type === "refresh_token");
    expect(simklRefreshes()).toHaveLength(0);

    // Under a day left: the refresh renews Simkl's token too.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6.5 * DAY_MS });
    try {
      const renewed = await refresh();
      expect(renewed.status).toBe(200);
      expect(simklRefreshes()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the grant when the user disconnected the app on Simkl", async () => {
    simklAccount(50);
    const { tokens, client_id } = await connect();
    fakeSimkl({
      [`POST ${API}/oauth2/token`]: () =>
        Response.json({ error: "invalid_grant" }, { status: 400 }),
    });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6.5 * DAY_MS });
    try {
      const response = await send("/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id,
        }),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_grant" });
    } finally {
      vi.useRealTimers();
    }
  });
});
