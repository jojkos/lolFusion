export type ChampCache = { version: string; names: string[]; fetchedAt: number };

// v2: v1 caches were written from an unfiltered DDragon payload and contain the
// duplicated `Jade_*` display names. Bumping the key drops those immediately
// instead of leaving players broken until the 7-day TTL expires.
export const CHAMP_CACHE_KEY = 'fusion_champ_cache_v2';
export const CHAMP_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * DDragon's champion.json is keyed by champion id, but it also ships alternate
 * art entries under `Prefix_Champion` keys (the 2026 `Jade_*` set is 60 of
 * them). Those carry the *same* `name` as the real champion, so anything built
 * from the raw map ends up with duplicates. No genuine champion key contains an
 * underscore — including MonkeyKing, JarvanIV, DrMundo and KogMaw — so the
 * underscore is a reliable discriminator for current and future variant sets.
 */
export function isBaseChampionKey(key: string): boolean {
  return !key.includes('_');
}

/** Sorted, de-duplicated champion display names from a raw DDragon champion map. */
export function championNamesFrom(
  data: Record<string, { name: string }>,
): string[] {
  const names = Object.entries(data)
    .filter(([key]) => isBaseChampionKey(key))
    .map(([, champ]) => champ.name);
  // Belt-and-braces: dedupe by name too, so a future variant set that doesn't
  // use the underscore convention still can't produce a duplicate row.
  return [...new Set(names)].sort();
}

export function isCacheFresh(
  cache: ChampCache | null,
  latestVersion: string,
  now: number,
): boolean {
  if (!cache) return false;
  if (cache.version !== latestVersion) return false;
  return now - cache.fetchedAt < CHAMP_CACHE_TTL_MS;
}

export function readChampCache(): ChampCache | null {
  try {
    const raw = localStorage.getItem(CHAMP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.version === 'string' &&
      Array.isArray(parsed.names) &&
      typeof parsed.fetchedAt === 'number'
    ) {
      return parsed as ChampCache;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeChampCache(cache: ChampCache): void {
  try {
    localStorage.setItem(CHAMP_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* ignore quota / unavailable storage */
  }
}
