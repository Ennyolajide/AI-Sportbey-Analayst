import { settings } from './settings';

/**
 * "Major leagues" filter. Entries are matched case-insensitively as substrings of "Country · League",
 * so "England · Premier League" is exact while "Champions League" matches any country's listing.
 */

let cache: { key: string; patterns: string[] } | null = null;

const patterns = (): string[] => {
    const raw = settings.get<string>('leagues.major');
    if (cache && cache.key === raw) return cache.patterns;
    const list = raw.split(/\n|,/).map(s => s.trim().toLowerCase()).filter(Boolean);
    cache = { key: raw, patterns: list };
    return list;
};

export const leagueLabel = (country: string, league: string) => `${country} · ${league}`;

// Youth, reserve, women's and amateur listings are never "major" unless named explicitly in the list.
const MINOR_MARKERS = /\b(women|u1\d|u2\d|reserve|reserves|amateur|primavera|youth|academy|b team|ii\b)/i;

/**
 * A pattern with " · " (country given) must equal the full label exactly, so "Portugal · Liga Portugal"
 * does not also match Liga Portugal 2. A pattern without a country is a substring match on the league
 * part only, so "Champions League" matches any country's listing.
 */
export const isMajorLeague = (country: string, league: string): boolean => {
    const label = leagueLabel(country || '', league || '').toLowerCase();
    const leagueOnly = (league || '').toLowerCase();
    const explicit = patterns().some(p => p.includes(' · ') && p === label);
    if (explicit) return true;
    if (MINOR_MARKERS.test(label)) return false;
    return patterns().some(p => !p.includes(' · ') && leagueOnly.includes(p));
};

export const majorOnlyDefault = (): boolean => settings.get<boolean>('leagues.majorOnly');
