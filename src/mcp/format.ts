import type { Kind, LibraryItem } from "../simkl/library";

/**
 * Shapes for the model: short keys, no image paths, and a link to each title's Simkl page, which
 * Simkl's API rules ask for wherever its data appears.
 */

const SECTION: Record<Kind, string> = { movie: "movies", show: "tv", anime: "anime" };

export function titleUrl(kind: Kind, simkl: number, slug?: string): string {
  return `https://simkl.com/${SECTION[kind]}/${simkl}/${slug ?? ""}`;
}

/** Simkl names the same thing differently per endpoint: movies/movie, tv/show, anime. */
export function kindOf(value: unknown): Kind | undefined {
  if (value === "movie" || value === "movies") return "movie";
  if (value === "show" || value === "tv" || value === "shows") return "show";
  if (value === "anime") return "anime";
  return undefined;
}

export type Library = Map<string, LibraryItem>;
export const libraryIndex = (items: LibraryItem[]): Library =>
  new Map(items.map((item) => [`${item.kind}:${item.simkl}`, item]));

/** The library entry, as the user's own status and rating, attached to a catalog title. */
export function mine(library: Library, kind: Kind, simkl: number) {
  const item = library.get(`${kind}:${simkl}`);
  if (!item) return { in_library: false };
  return {
    in_library: true,
    my_status: item.status,
    my_rating: item.userRating,
  };
}

export function libraryEntry(item: LibraryItem) {
  return compact({
    type: item.kind,
    title: item.title,
    year: item.year,
    simkl_id: item.simkl,
    imdb_id: item.ids.imdb,
    status: item.status,
    my_rating: item.userRating,
    rated_at: day(item.ratedAt),
    last_watched_at: day(item.lastWatchedAt),
    added_at: day(item.addedAt),
    episodes:
      item.kind === "movie" || item.totalEpisodes === undefined
        ? undefined
        : `${item.watchedEpisodes ?? 0}/${item.totalEpisodes}`,
    next_to_watch: item.nextToWatch,
    anime_type: item.animeType,
    url: titleUrl(item.kind, item.simkl, item.slug),
  });
}

type Ids = { simkl?: number; simkl_id?: number; slug?: string; imdb?: string };
type Ratings = {
  simkl?: { rating?: number; votes?: number };
  imdb?: { rating?: number; votes?: number };
};

/** A title from search, trending, browsing or recommendations. */
export function catalogEntry(
  library: Library,
  kind: Kind,
  raw: {
    title?: string;
    en_title?: string | null;
    year?: number | null;
    ids?: Ids;
    ratings?: Ratings;
    genres?: string[];
    overview?: string;
    runtime?: string | number;
    release_date?: string;
    anime_type?: string;
  },
) {
  const simkl = Number(raw.ids?.simkl ?? raw.ids?.simkl_id);
  return compact({
    type: kind,
    title: raw.title,
    english_title: raw.en_title ?? undefined,
    year: raw.year ?? yearOf(raw.release_date),
    simkl_id: simkl,
    imdb_id: raw.ids?.imdb,
    simkl_rating: raw.ratings?.simkl?.rating,
    imdb_rating: raw.ratings?.imdb?.rating,
    genres: raw.genres,
    runtime: raw.runtime,
    anime_type: raw.anime_type,
    overview: raw.overview,
    ...mine(library, kind, simkl),
    url: titleUrl(kind, simkl, raw.ids?.slug),
  });
}

/** Leaves out empty fields, so lists of titles stay short. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, field]) => field !== undefined && field !== null && field !== "",
    ),
  ) as Partial<T>;
}

const day = (timestamp: string | null) => timestamp?.slice(0, 10);

function yearOf(date?: string): number | undefined {
  const match = date?.match(/\b(\d{4})\b/);
  return match ? Number(match[1]) : undefined;
}
