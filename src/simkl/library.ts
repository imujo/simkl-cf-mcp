import type { Simkl } from "./client";

/**
 * The user's library, kept in KV and refreshed the way Simkl's sync guide requires
 * (https://api.simkl.org/guides/sync): one full pull the first time, then `/sync/activities` on
 * every read, and only the deltas that moved. Polling `/sync/all-items` without that gate gets an
 * app's client ID suspended, so nothing else in this Worker calls it.
 */

export type Kind = "movie" | "show" | "anime";
export type Status = "watching" | "plantowatch" | "hold" | "completed" | "dropped";

export interface LibraryItem {
  kind: Kind;
  simkl: number;
  slug?: string;
  title: string;
  year: number | null;
  /** External IDs such as imdb, tmdb, tvdb, mal. */
  ids: Record<string, string | number>;
  status: Status | null;
  userRating: number | null;
  ratedAt: string | null;
  addedAt: string | null;
  lastWatchedAt: string | null;
  /** Shows and anime only. */
  watchedEpisodes?: number;
  totalEpisodes?: number;
  lastWatched?: string | null;
  nextToWatch?: string | null;
  animeType?: string;
}

interface Stored {
  version: 1;
  activities: Activities;
  items: LibraryItem[];
}

type Timestamps = Record<string, string | null | undefined>;
export interface Activities {
  all?: string | null;
  movies?: Timestamps;
  tv_shows?: Timestamps;
  anime?: Timestamps;
  [key: string]: unknown;
}

type Media = { title?: string; year?: number | null; ids?: Record<string, string | number> };
type RawEntry = {
  movie?: Media;
  show?: Media;
  status?: Status | null;
  user_rating?: number | null;
  user_rated_at?: string | null;
  added_to_watchlist_at?: string | null;
  last_watched_at?: string | null;
  last_watched?: string | null;
  next_to_watch?: string | null;
  watched_episodes_count?: number;
  total_episodes_count?: number;
  anime_type?: string;
};
type RawLibrary = {
  movies?: RawEntry[] | null;
  shows?: RawEntry[] | null;
  anime?: RawEntry[] | null;
};

const GROUPS = [
  ["movies", "movie"],
  ["shows", "show"],
  ["anime", "anime"],
] as const;
const DOMAINS = ["movies", "tv_shows", "anime"] as const;
const LISTS: Status[] = ["plantowatch", "watching", "completed", "hold", "dropped"];

const keyOf = (item: { kind: Kind; simkl: number }) => `${item.kind}:${item.simkl}`;
const storageKey = (userId: number) => `library:v1:${userId}`;
/** A library nobody has read for this long is dropped; the next read pulls it again. */
const KEEP_SECONDS = 60 * 60 * 24 * 60;

export async function loadLibrary(
  kv: KVNamespace,
  simkl: Simkl,
  userId: number,
): Promise<LibraryItem[]> {
  const activities = await simkl.get<Activities>("/sync/activities");
  const stored = await kv.get<Stored>(storageKey(userId), "json");

  let items: LibraryItem[];
  if (stored?.version !== 1 || !stored.activities.all) {
    items = normalize(await simkl.get<RawLibrary>("/sync/all-items"));
  } else if (stored.activities.all === activities.all) {
    return stored.items;
  } else {
    items = await applyDeltas(simkl, stored, activities);
  }

  const next: Stored = { version: 1, activities, items };
  await kv.put(storageKey(userId), JSON.stringify(next), { expirationTtl: KEEP_SECONDS });
  return items;
}

/** Forget the stored library, such as when the user disconnects. */
export function forgetLibrary(kv: KVNamespace, userId: number): Promise<void> {
  return kv.delete(storageKey(userId));
}

async function applyDeltas(
  simkl: Simkl,
  stored: Stored,
  activities: Activities,
): Promise<LibraryItem[]> {
  const since = stored.activities.all as string;
  const moved = (field: string) =>
    DOMAINS.some(
      (domain) =>
        (activities[domain]?.[field] ?? null) !== (stored.activities[domain]?.[field] ?? null),
    );

  const items = new Map(stored.items.map((item) => [keyOf(item), item]));
  const upsert = (raw: RawLibrary) => {
    for (const item of normalize(raw)) items.set(keyOf(item), item);
  };

  // Entries that moved between lists, were added, or had episodes marked.
  if (LISTS.some(moved)) {
    upsert(await simkl.get<RawLibrary>("/sync/all-items", { date_from: since }));
  }
  // A rating-only change never shows up in the list delta. A removed rating comes back as null.
  if (moved("rated_at")) {
    upsert(await simkl.get<RawLibrary>("/sync/ratings", { date_from: since }));
  }
  // Removals don't appear in any delta; only a diff against the full list of IDs finds them.
  if (moved("removed_from_list")) {
    const present = new Set(
      normalize(await simkl.get<RawLibrary>("/sync/all-items", { extended: "simkl_ids_only" })).map(
        keyOf,
      ),
    );
    for (const key of items.keys()) if (!present.has(key)) items.delete(key);
  }
  return [...items.values()];
}

export function normalize(raw: RawLibrary | null): LibraryItem[] {
  const items: LibraryItem[] = [];
  if (!raw || typeof raw !== "object") return items;
  for (const [group, kind] of GROUPS) {
    for (const entry of raw[group] ?? []) {
      const media = entry.movie ?? entry.show;
      const simkl = Number(media?.ids?.simkl);
      if (!media || !Number.isInteger(simkl)) continue;
      const { simkl: _, slug, ...ids } = media.ids ?? {};
      const item: LibraryItem = {
        kind,
        simkl,
        slug: typeof slug === "string" ? slug : undefined,
        title: media.title ?? "",
        year: media.year ?? null,
        ids,
        status: entry.status ?? null,
        userRating: entry.user_rating ?? null,
        ratedAt: entry.user_rated_at ?? null,
        addedAt: entry.added_to_watchlist_at ?? null,
        lastWatchedAt: entry.last_watched_at ?? null,
      };
      if (kind !== "movie") {
        item.watchedEpisodes = entry.watched_episodes_count;
        item.totalEpisodes = entry.total_episodes_count;
        item.lastWatched = entry.last_watched ?? null;
        item.nextToWatch = entry.next_to_watch ?? null;
      }
      if (entry.anime_type) item.animeType = entry.anime_type;
      items.push(item);
    }
  }
  return items;
}
