/**
 * A small client for the Simkl API. It follows Simkl's API rules
 * (https://api.simkl.org/api-rules): every request names the app, catalog lookups go without a
 * token so Cloudflare can serve them from cache, and requests are sent one at a time.
 */

export const API = "https://api.simkl.com";
export const DATA = "https://data.simkl.in";
export const APP_NAME = "simkl-cf-mcp";
/** Kept in step with package.json by a test. */
export const APP_VERSION = "0.1.0";
const USER_AGENT = `${APP_NAME}/${APP_VERSION}`;

export class SimklError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "SimklError";
  }
}

/** A URL on Simkl with the parameters every request must carry. */
export function simklUrl(
  base: string,
  path: string,
  clientId: string,
  query: Record<string, string | number | undefined> = {},
): URL {
  const url = new URL(path, base);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("app-name", APP_NAME);
  url.searchParams.set("app-version", APP_VERSION);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url;
}

type Query = Record<string, string | number | undefined>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Simkl {
  constructor(
    private readonly clientId: string,
    private readonly accessToken?: string,
  ) {}

  /** A request about the signed-in user. Counts against their daily allowance. */
  get<T>(path: string, query?: Query): Promise<T> {
    return this.send<T>("GET", simklUrl(API, path, this.clientId, query), true);
  }

  post<T>(path: string, body: unknown, query?: Query): Promise<T> {
    return this.send<T>("POST", simklUrl(API, path, this.clientId, query), true, body);
  }

  /**
   * A cached catalog lookup (`/movies/{id}`, `/tv/{id}`, `/anime/{id}`). Sent without the token:
   * Simkl serves these from Cloudflare's cache, free of any quota, but only when the request
   * carries no Authorization header.
   */
  catalog<T>(path: string, query?: Query): Promise<T> {
    return this.send<T>("GET", simklUrl(API, path, this.clientId, query), false);
  }

  /** A static data file on data.simkl.in, such as trending. Free and cached. */
  data<T>(path: string): Promise<T> {
    return this.send<T>("GET", simklUrl(DATA, path, this.clientId), false);
  }

  private async send<T>(method: string, url: URL, authorized: boolean, body?: unknown): Promise<T> {
    const headers = new Headers({ "User-Agent": USER_AGENT, Accept: "application/json" });
    if (authorized) {
      if (!this.accessToken) throw new SimklError("Not signed in to Simkl.", 401);
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    }
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const init: RequestInit = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    };

    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, init);
      const text = await response.text();
      const data = parse(text);
      if (response.ok) return data as T;

      const code = errorCode(data);
      // The per-second rate (10 GET, 1 POST) and the per-user write lock both clear within
      // seconds; everything else is final.
      const retryIn =
        response.status === 429 && code === "rate_limit"
          ? 1100
          : response.status === 400 && code === "RATE_LIMIT"
            ? 2000
            : 0;
      if (retryIn && attempt === 0) {
        await sleep(retryIn);
        continue;
      }
      throw toError(response, code, data);
    }
  }
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorCode(data: unknown): string | undefined {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") {
    return data.error;
  }
  return undefined;
}

function toError(response: Response, code: string | undefined, data: unknown): SimklError {
  const { status } = response;
  if (status === 401) {
    return new SimklError(
      "Simkl no longer accepts this connection. Reconnect the Simkl connector to sign in again.",
      status,
      code,
    );
  }
  if (status === 403 && code === "insufficient_scope") {
    return new SimklError(
      "This connection is read-only. Reconnect and allow changes to update Simkl.",
      status,
      code,
    );
  }
  if (status === 429 && code === "user_limit_exceeded") {
    const seconds = Number(response.headers.get("Retry-After"));
    const hours = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 3600) : undefined;
    return new SimklError(
      `This Simkl account has used today's API allowance${hours ? `; it resets in about ${hours} h` : ""}. ` +
        "Usage per app is at https://simkl.com/settings/connected-apps/",
      status,
      code,
    );
  }
  const message =
    data && typeof data === "object" && "message" in data && typeof data.message === "string"
      ? data.message
      : (code ?? response.statusText);
  return new SimklError(`Simkl answered ${status}: ${message}`, status, code);
}
