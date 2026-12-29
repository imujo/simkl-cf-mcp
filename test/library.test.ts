import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import packageJson from "../package.json";
import { APP_VERSION, Simkl } from "../src/simkl/client";
import { loadLibrary } from "../src/simkl/library";
import { ACTIVITIES, fakeSimkl, LIBRARY } from "./fake-simkl";

const API = "api.simkl.com";
const simkl = () => new Simkl("test-client-id", "simkl_at_test");
let user = 0;

beforeEach(() => {
  // A fresh user per test, so stored libraries don't leak between them.
  user += 1;
});

describe("library sync", () => {
  it("pulls the whole library once, then only checks activities", async () => {
    const calls = fakeSimkl({
      [`GET ${API}/sync/activities`]: () => ACTIVITIES,
      [`GET ${API}/sync/all-items`]: () => LIBRARY,
    });

    const first = await loadLibrary(env.LIBRARY_KV, simkl(), user);
    expect(first.map((item) => item.title)).toEqual(["Arrival", "Dune: Part Two", "Severance"]);
    expect(first[0]).toMatchObject({
      kind: "movie",
      simkl: 101,
      slug: "arrival",
      ids: { imdb: "tt2543164", tmdb: "329865" },
      userRating: 9,
    });
    expect(first[2]).toMatchObject({ kind: "show", watchedEpisodes: 4, nextToWatch: "S01E05" });

    const second = await loadLibrary(env.LIBRARY_KV, simkl(), user);
    expect(second).toEqual(first);
    expect(calls.map((call) => call.url.pathname)).toEqual([
      "/sync/activities",
      "/sync/all-items",
      "/sync/activities",
    ]);
  });

  it("sends the parameters Simkl requires on every request", async () => {
    const calls = fakeSimkl({
      [`GET ${API}/sync/activities`]: () => ACTIVITIES,
      [`GET ${API}/sync/all-items`]: () => LIBRARY,
    });
    await loadLibrary(env.LIBRARY_KV, simkl(), user);
    for (const call of calls) {
      expect(call.url.searchParams.get("client_id")).toBe("test-client-id");
      expect(call.url.searchParams.get("app-name")).toBe("simkl-cf-mcp");
      expect(call.url.searchParams.get("app-version")).toBe(APP_VERSION);
      expect(call.authorized).toBe(true);
    }
    expect(APP_VERSION).toBe(packageJson.version);
  });

  it("applies list changes, rating changes and removals as deltas", async () => {
    fakeSimkl({
      [`GET ${API}/sync/activities`]: () => ACTIVITIES,
      [`GET ${API}/sync/all-items`]: () => LIBRARY,
    });
    await loadLibrary(env.LIBRARY_KV, simkl(), user);

    const moved = {
      ...ACTIVITIES,
      all: "2026-12-05T00:00:00Z",
      movies: {
        ...ACTIVITIES.movies,
        completed: "2026-12-05T00:00:00Z",
        rated_at: "2026-12-05T00:00:00Z",
      },
      tv_shows: { ...ACTIVITIES.tv_shows, removed_from_list: "2026-12-05T00:00:00Z" },
    };
    const calls = fakeSimkl({
      [`GET ${API}/sync/activities`]: () => moved,
      [`GET ${API}/sync/all-items`]: (url) =>
        url.searchParams.get("extended") === "simkl_ids_only"
          ? { movies: [{ movie: { ids: { simkl: 101 } } }, { movie: { ids: { simkl: 102 } } }] }
          : {
              movies: [
                {
                  ...LIBRARY.movies[1],
                  status: "completed",
                  last_watched_at: "2026-12-05T00:00:00Z",
                },
              ],
            },
      // Arrival's rating was removed.
      [`GET ${API}/sync/ratings`]: () => ({
        movies: [{ ...LIBRARY.movies[0], user_rating: null, user_rated_at: null }],
      }),
    });

    const items = await loadLibrary(env.LIBRARY_KV, simkl(), user);
    expect(items.map((item) => [item.title, item.status, item.userRating])).toEqual([
      ["Arrival", "completed", null],
      ["Dune: Part Two", "completed", null],
    ]);
    const since = calls.filter((call) => call.url.searchParams.has("date_from"));
    expect(since.map((call) => call.url.searchParams.get("date_from"))).toEqual([
      ACTIVITIES.all,
      ACTIVITIES.all,
    ]);
  });

  it("leaves the stored library alone when a delta fails", async () => {
    fakeSimkl({
      [`GET ${API}/sync/activities`]: () => ACTIVITIES,
      [`GET ${API}/sync/all-items`]: () => LIBRARY,
    });
    await loadLibrary(env.LIBRARY_KV, simkl(), user);

    const moved = {
      ...ACTIVITIES,
      all: "2026-12-06T00:00:00Z",
      movies: { ...ACTIVITIES.movies, completed: "2026-12-06T00:00:00Z" },
    };
    fakeSimkl({
      [`GET ${API}/sync/activities`]: () => moved,
      [`GET ${API}/sync/all-items`]: () => new Response("{}", { status: 500 }),
    });
    await expect(loadLibrary(env.LIBRARY_KV, simkl(), user)).rejects.toThrow("500");

    // The next read retries the same delta from the old snapshot.
    const calls = fakeSimkl({
      [`GET ${API}/sync/activities`]: () => moved,
      [`GET ${API}/sync/all-items`]: () => ({}),
    });
    await loadLibrary(env.LIBRARY_KV, simkl(), user);
    expect(calls[1]?.url.searchParams.get("date_from")).toBe(ACTIVITIES.all);
  });
});
