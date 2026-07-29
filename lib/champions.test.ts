import { describe, it, expect } from 'vitest';
import {
  isCacheFresh,
  isBaseChampionKey,
  championNamesFrom,
  CHAMP_CACHE_TTL_MS,
  type ChampCache,
} from './champions';

const base: ChampCache = { version: '14.1.1', names: ['Ahri'], fetchedAt: 1000 };

// Regression: in 2026 Riot added 60 `Jade_*` chroma entries to champion.json.
// They carry the *same* display name as their base champion, which produced
// duplicate dropdown rows and duplicate React keys.
const DDRAGON_SAMPLE = {
  Ahri: { id: 'Ahri', name: 'Ahri' },
  Brand: { id: 'Brand', name: 'Brand' },
  Braum: { id: 'Braum', name: 'Braum' },
  Jade_Ahri: { id: 'Jade_Ahri', name: 'Ahri' },
  Jade_Brand: { id: 'Jade_Brand', name: 'Brand' },
  MonkeyKing: { id: 'MonkeyKing', name: 'Wukong' },
  Jade_Wukong: { id: 'Jade_Wukong', name: 'Wukong' },
};

describe('isBaseChampionKey', () => {
  it('accepts real champion keys, including multi-word ones', () => {
    for (const k of ['Ahri', 'MonkeyKing', 'JarvanIV', 'DrMundo', 'KogMaw']) {
      expect(isBaseChampionKey(k)).toBe(true);
    }
  });
  it('rejects underscore-prefixed variant keys', () => {
    expect(isBaseChampionKey('Jade_Ahri')).toBe(false);
    expect(isBaseChampionKey('Jade_Wukong')).toBe(false);
  });
});

describe('championNamesFrom', () => {
  it('drops Jade variants so each champion appears exactly once', () => {
    expect(championNamesFrom(DDRAGON_SAMPLE)).toEqual([
      'Ahri',
      'Brand',
      'Braum',
      'Wukong',
    ]);
  });
  it('returns no duplicate names', () => {
    const names = championNamesFrom(DDRAGON_SAMPLE);
    expect(names.length).toBe(new Set(names).size);
  });
  it('keeps the base entry when only a variant would sort first', () => {
    // 'Jade_Zilean' sorts before 'Zilean' — a naive sort-then-dedupe keeps the wrong one.
    const names = championNamesFrom({
      Jade_Zilean: { name: 'Zilean' },
      Zilean: { name: 'Zilean' },
    });
    expect(names).toEqual(['Zilean']);
  });
  it('is defensive about same-name duplicates that survive key filtering', () => {
    const names = championNamesFrom({
      A: { name: 'Dup' },
      B: { name: 'Dup' },
    });
    expect(names).toEqual(['Dup']);
  });
});

describe('isCacheFresh', () => {
  it('is false for a null cache', () => {
    expect(isCacheFresh(null, '14.1.1', 5000)).toBe(false);
  });
  it('is false when the version differs (new champ released)', () => {
    expect(isCacheFresh(base, '14.2.1', base.fetchedAt + 1000)).toBe(false);
  });
  it('is false when older than the TTL even if version matches', () => {
    expect(isCacheFresh(base, '14.1.1', base.fetchedAt + CHAMP_CACHE_TTL_MS + 1)).toBe(false);
  });
  it('is true when version matches and within TTL', () => {
    expect(isCacheFresh(base, '14.1.1', base.fetchedAt + 1000)).toBe(true);
  });
});
