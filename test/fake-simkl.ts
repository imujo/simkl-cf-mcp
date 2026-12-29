import { vi } from "vitest";

/** One answer from the fake Simkl: a JSON body, or a full Response for errors. */
type Answer = unknown | Response;
type Route = (url: URL, body: unknown) => Answer | Promise<Answer>;

export interface Call {
  method: string;
  url: URL;
  body: unknown;
  authorized: boolean;
}

/**
 * Replaces fetch with a fake Simkl. Routes are keyed "METHOD host/path"; a request nobody
 * answers fails the test. All data is made up.
 */
export function fakeSimkl(routes: Record<string, Route>) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const body = parseBody(text, request.headers.get("Content-Type"));
    calls.push({
      method: request.method,
      url,
      body,
      authorized: request.headers.has("Authorization"),
    });
    const route = routes[`${request.method} ${url.host}${url.pathname}`];
    if (!route) throw new Error(`Unexpected request: ${request.method} ${url}`);
    const answer = await route(url, body);
    return answer instanceof Response ? answer : Response.json(answer);
  });
  return calls;
}

function parseBody(text: string, type: string | null): unknown {
  if (!text) return undefined;
  if (type?.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  return JSON.parse(text);
}

export const ACTIVITIES = {
  all: "2026-12-01T10:00:00Z",
  movies: {
    all: "2026-12-01T10:00:00Z",
    rated_at: "2026-11-01T00:00:00Z",
    completed: "2026-12-01T10:00:00Z",
    plantowatch: "2026-10-01T00:00:00Z",
    dropped: null,
    removed_from_list: "2026-01-01T00:00:00Z",
  },
  tv_shows: {
    all: "2026-11-20T00:00:00Z",
    rated_at: "2026-11-01T00:00:00Z",
    watching: "2026-11-20T00:00:00Z",
    completed: "2026-10-01T00:00:00Z",
    plantowatch: null,
    hold: null,
    dropped: null,
    removed_from_list: null,
  },
  anime: { all: null },
};

export const LIBRARY = {
  movies: [
    {
      status: "completed",
      user_rating: 9,
      user_rated_at: "2026-11-01T00:00:00Z",
      added_to_watchlist_at: "2026-05-01T00:00:00Z",
      last_watched_at: "2026-12-01T10:00:00Z",
      movie: {
        title: "Arrival",
        year: 2016,
        ids: { simkl: 101, slug: "arrival", imdb: "tt2543164", tmdb: "329865" },
      },
    },
    {
      status: "plantowatch",
      user_rating: null,
      added_to_watchlist_at: "2026-10-01T00:00:00Z",
      last_watched_at: null,
      movie: { title: "Dune: Part Two", year: 2024, ids: { simkl: 102, slug: "dune-part-two" } },
    },
  ],
  shows: [
    {
      status: "watching",
      user_rating: 8,
      user_rated_at: "2026-11-01T00:00:00Z",
      last_watched_at: "2026-11-20T00:00:00Z",
      last_watched: "S01E04",
      next_to_watch: "S01E05",
      watched_episodes_count: 4,
      total_episodes_count: 10,
      show: { title: "Severance", year: 2022, ids: { simkl: 201, slug: "severance" } },
    },
  ],
};
