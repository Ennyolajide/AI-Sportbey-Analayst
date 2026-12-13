import { getAllSettingRows, setSettingRows } from './db';

/**
 * Admin-configurable settings. Defaults live here; overrides live in the settings table.
 * Values are cached in memory and the cache is replaced on every update.
 */

export type SettingType = 'number' | 'boolean' | 'string' | 'select';

export interface SettingDef {
    key: string;
    label: string;
    group: string;
    type: SettingType;
    default: number | boolean | string;
    description?: string;
    min?: number;
    max?: number;
    step?: number;
    options?: string[];
    secret?: boolean;
}

export const SETTINGS_SCHEMA: SettingDef[] = [
    // Leagues
    { key: 'leagues.majorOnly', label: 'Major leagues only', group: 'Leagues', type: 'boolean', default: true,
      description: 'On: the Games list, AI scout, slips and target slips use only the leagues below. Off: every league SportyBet lists.' },
    { key: 'leagues.major', label: 'Major leagues', group: 'Leagues', type: 'string',
      default: 'England · Premier League, England · Championship, England · FA Cup, England · EFL Cup, Spain · LaLiga, Spain · Copa del Rey, Italy · Serie A, Italy · Coppa Italia, Germany · Bundesliga, Germany · DFB Pokal, France · Ligue 1, France · Coupe de France, Netherlands · Eredivisie, Portugal · Liga Portugal, Turkiye · Super Lig, Belgium · Pro League, Scotland · Premiership, Champions League, Europa League, Conference League, Saudi Arabia · Saudi Pro League, USA · MLS, Argentina · Liga Profesional, Brazil · Serie A, World Cup, Euro Championship, Nations League, Copa America, Africa Cup of Nations, AFCON',
      description: 'Comma-separated, matched as "Country · League" (case-insensitive, partial allowed). "Champions League" matches any country.' },
    { key: 'fixtures.fullMarketsMajorOnly', label: 'Full catalogue for major leagues only', group: 'Leagues', type: 'boolean', default: true,
      description: 'Update Data fetches every market only for major-league games. Makes an update take about a minute instead of eight.' },

    // Fixtures
    { key: 'fixtures.horizonDays', label: 'Fixture horizon (days)', group: 'Fixtures', type: 'number', default: 14, min: 1, max: 90, step: 1,
      description: 'How many days ahead to pull and store games from SportyBet.' },
    { key: 'fixtures.autoRefresh', label: 'Refresh automatically', group: 'Fixtures', type: 'boolean', default: false,
      description: 'Off: data is fetched once and only updated when you press "Update Data". On: refreshes on the interval below.' },
    { key: 'fixtures.refreshMinutes', label: 'Auto-refresh interval (minutes)', group: 'Fixtures', type: 'number', default: 360, min: 5, max: 1440, step: 5,
      description: 'Only used when automatic refresh is on.' },
    { key: 'fixtures.markets', label: 'Core markets (bulk feed)', group: 'Fixtures', type: 'string', default: '1,10,11,18,29,26,47,60,63,68,75,19,20,14,16',
      description: 'Market ids pulled for every game in the horizon on each refresh. The full catalogue is then fetched per game for games close to kick-off.' },
    { key: 'fixtures.pageSize', label: 'Bulk page size', group: 'Fixtures', type: 'number', default: 50, min: 10, max: 100, step: 10,
      description: 'Games per bulk request. The bookmaker times out around 7,000 outcomes per request; the fetcher halves this automatically on a timeout.' },
    { key: 'fixtures.fullMarketsHours', label: 'Full market catalogue window (hours)', group: 'Fixtures', type: 'number', default: 336, min: 0, max: 2160, step: 12,
      description: 'During an update, games kicking off within this window get every market SportyBet offers (about 0.5 s per game). 0 disables.' },
    { key: 'fixtures.fullMarketsStaleMinutes', label: 'Treat catalogue as stale after (minutes)', group: 'Fixtures', type: 'number', default: 60, min: 15, max: 10080, step: 15,
      description: 'An update re-fetches catalogues older than this. Lower it to make "Update Data" refresh everything.' },
    { key: 'fixtures.includePlayerMarkets', label: 'Store player props', group: 'Fixtures', type: 'boolean', default: false,
      description: 'Goalscorer, cards, shots and other player markets add ~1,000 outcomes per game. Stored for browsing only; never used in picks or slips.' },
    { key: 'fixtures.enrichBatchSize', label: 'Catalogue batch size', group: 'Fixtures', type: 'number', default: 20, min: 5, max: 100, step: 5,
      description: 'Games the background market worker fetches per batch before pausing.' },
    { key: 'fixtures.enrichPauseSeconds', label: 'Pause between batches (seconds)', group: 'Fixtures', type: 'number', default: 3, min: 0, max: 120, step: 1 },
    { key: 'fixtures.concurrency', label: 'Parallel requests', group: 'Fixtures', type: 'number', default: 2, min: 1, max: 8, step: 1,
      description: 'Per-game catalogue fetches in flight at once. SportyBet starts returning empty responses above 2 to 3; failures are retried on the next refresh.' },
    { key: 'fixtures.keepDays', label: 'Keep finished games (days)', group: 'Fixtures', type: 'number', default: 7, min: 1, max: 365, step: 1,
      description: 'Games older than this are pruned to keep the database small.' },

    // AI scout
    { key: 'scout.shortlistSize', label: 'Shortlist size sent to AI', group: 'AI Scout', type: 'number', default: 40, min: 10, max: 120, step: 5,
      description: 'How many candidate selections the AI sees per scan. More means more variety and a slower, costlier call.' },
    { key: 'scout.maxPicks', label: 'Max picks per scan', group: 'AI Scout', type: 'number', default: 15, min: 3, max: 40, step: 1 },
    { key: 'scout.cacheMinutes', label: 'Reuse scan results for (minutes)', group: 'AI Scout', type: 'number', default: 15, min: 0, max: 1440, step: 5,
      description: 'Identical scans within this window reuse the last result instead of calling the AI again.' },
    { key: 'scout.maxOdds', label: 'Max odds considered', group: 'AI Scout', type: 'number', default: 6, min: 1.5, max: 50, step: 0.5 },
    { key: 'scout.bankerQuota', label: 'Bankers in shortlist', group: 'AI Scout', type: 'number', default: 16, min: 0, max: 60, step: 1, description: 'Odds below 1.50.' },
    { key: 'scout.valueQuota', label: 'Value picks in shortlist', group: 'AI Scout', type: 'number', default: 16, min: 0, max: 60, step: 1, description: 'Odds 1.50 to 2.59.' },
    { key: 'scout.boosterQuota', label: 'Boosters in shortlist', group: 'AI Scout', type: 'number', default: 8, min: 0, max: 40, step: 1, description: 'Odds 2.60 and up.' },
    { key: 'scout.excludeKeywords', label: 'Exclude leagues containing', group: 'AI Scout', type: 'string', default: 'U19,U20,U21,U23,Women,Reserve,Friendly,Youth',
      description: 'Comma separated words. Any league or team containing one is left out of the shortlist.' },

    // AI provider
    { key: 'ai.provider', label: 'AI provider', group: 'AI Provider', type: 'select', default: 'env', options: ['env', 'claude-code', 'anthropic'],
      description: '"env" uses AI_PROVIDER from .env. Claude Code uses your local subscription login; Anthropic uses an API key.' },
    { key: 'ai.model', label: 'Model override', group: 'AI Provider', type: 'string', default: '',
      description: 'Blank uses the model from .env. For Claude Code use an alias such as sonnet, opus or haiku; for the API use a model id.' },
    { key: 'ai.effort', label: 'Effort', group: 'AI Provider', type: 'select', default: 'env', options: ['env', 'low', 'medium', 'high', 'xhigh'],
      description: 'Higher effort means slower, more careful reasoning. "high" is the sweet spot for analysis.' },
    { key: 'ai.fastMode', label: 'Fast mode (Opus 5.5, API only)', group: 'AI Provider', type: 'boolean', default: true,
      description: 'Up to 2.5x faster responses from the same model, billed at twice the token price. Ignored for other models and for Claude Code.' },

    // Auth
    { key: 'auth.requireEmailVerification', label: 'Require email verification', group: 'Login & Security', type: 'boolean', default: false,
      description: 'Off means accounts are active immediately. Turn on once SMTP is configured in .env.' },
    { key: 'auth.codeExpiryMinutes', label: 'Verification code expiry (minutes)', group: 'Login & Security', type: 'number', default: 15, min: 1, max: 1440, step: 1 },
    { key: 'auth.resendCooldownMinutes', label: 'Resend code cooldown (minutes)', group: 'Login & Security', type: 'number', default: 2, min: 0, max: 60, step: 1 },
    { key: 'auth.minPasswordLength', label: 'Minimum password length', group: 'Login & Security', type: 'number', default: 8, min: 4, max: 64, step: 1 },
    { key: 'auth.maxFailedLogins', label: 'Failed logins before lockout', group: 'Login & Security', type: 'number', default: 5, min: 1, max: 50, step: 1 },
    { key: 'auth.lockoutMinutes', label: 'Lockout duration (minutes)', group: 'Login & Security', type: 'number', default: 15, min: 1, max: 1440, step: 1 },
    { key: 'auth.tokenDays', label: 'Session length (days)', group: 'Login & Security', type: 'number', default: 7, min: 1, max: 90, step: 1 },
    { key: 'auth.allowRegistration', label: 'Allow new registrations', group: 'Login & Security', type: 'boolean', default: true },

    // Targets
    { key: 'targets.list', label: 'Target multipliers', group: 'Targets', type: 'string', default: '10,20,50',
      description: 'Comma-separated odds targets. One best-chance slip is built for each from major-league games.' },
    { key: 'targets.minLegProbability', label: 'Min probability per leg', group: 'Targets', type: 'number', default: 0.55, min: 0.2, max: 0.9, step: 0.05,
      description: 'Legs below this bookmaker probability are never used in a target slip.' },
    { key: 'targets.maxLegs', label: 'Max legs per target slip', group: 'Targets', type: 'number', default: 8, min: 2, max: 15, step: 1 },
    { key: 'targets.alternates', label: 'Alternative slips per target', group: 'Targets', type: 'number', default: 2, min: 0, max: 5, step: 1 },

    // Slips
    { key: 'slips.count', label: 'Slips to generate', group: 'Slips', type: 'number', default: 18, min: 15, max: 60, step: 1,
      description: 'How many distinct slips the generator returns for a period. Minimum 15.' },
    { key: 'slips.maxLegs', label: 'Max legs per slip', group: 'Slips', type: 'number', default: 10, min: 2, max: 20, step: 1 },
    { key: 'slips.minLegProbability', label: 'Min probability per leg', group: 'Slips', type: 'number', default: 0.45, min: 0.1, max: 0.9, step: 0.05,
      description: 'Selections below this bookmaker probability are never used as legs, except in Booster slips which go 0.15 lower.' },
    { key: 'slips.maxOverlap', label: 'Max overlap between slips', group: 'Slips', type: 'number', default: 0.6, min: 0.2, max: 1, step: 0.1,
      description: 'Two slips sharing more than this fraction of legs count as duplicates and the later one is rebuilt.' },
    { key: 'slips.cacheMinutes', label: 'Reuse generated slips for (minutes)', group: 'Slips', type: 'number', default: 10, min: 0, max: 1440, step: 5 },
    { key: 'slips.keepDays', label: 'Keep generated slips (days)', group: 'Slips', type: 'number', default: 14, min: 1, max: 365, step: 1 },

    // Booking
    { key: 'book.maxSelections', label: 'Max selections per slip', group: 'Picks', type: 'number', default: 60, min: 2, max: 200, step: 1,
      description: 'SportyBet accepted 41 selections in one slip in testing. Above this, "Book All" splits the picks across several slips and shows every code.' },

    // Picks
    { key: 'picks.defaultMinConfidence', label: 'Default min confidence', group: 'Picks', type: 'number', default: 0.70, min: 0.3, max: 0.95, step: 0.05 },
    { key: 'picks.defaultMinOdds', label: 'Default min odds', group: 'Picks', type: 'number', default: 1.15, min: 1.01, max: 5, step: 0.01 },
    { key: 'picks.topLimit', label: 'Max picks shown', group: 'Picks', type: 'number', default: 100, min: 10, max: 500, step: 10 },
    { key: 'picks.sharePickThreshold', label: 'Share-code pick threshold', group: 'Picks', type: 'number', default: 0.80, min: 0.5, max: 0.99, step: 0.01,
      description: 'Selections from analyzed share codes at or above this probability join the Top Picks pool.' },
];

const byKey = new Map(SETTINGS_SCHEMA.map(d => [d.key, d]));
let cache: Record<string, any> | null = null;

const parse = (def: SettingDef, raw: string): any => {
    switch (def.type) {
        case 'number': { const n = Number(raw); return Number.isFinite(n) ? n : def.default; }
        case 'boolean': return raw === 'true' || raw === '1';
        default: return raw;
    }
};

const load = (): Record<string, any> => {
    if (cache) return cache;
    const rows = getAllSettingRows();
    const out: Record<string, any> = {};
    for (const def of SETTINGS_SCHEMA) out[def.key] = def.key in rows ? parse(def, rows[def.key]) : def.default;
    cache = out;
    return out;
};

export const settings = {
    get<T = any>(key: string): T {
        if (!byKey.has(key)) throw new Error(`Unknown setting ${key}`);
        return load()[key] as T;
    },
    all(): Record<string, any> { return { ...load() }; },
    schema(): SettingDef[] { return SETTINGS_SCHEMA; },

    /** Validates and persists a partial update. Returns the keys that changed and any rejections. */
    update(partial: Record<string, unknown>): { changed: string[]; errors: Record<string, string> } {
        const toWrite: Record<string, string> = {};
        const errors: Record<string, string> = {};
        for (const [key, value] of Object.entries(partial)) {
            const def = byKey.get(key);
            if (!def) { errors[key] = 'Unknown setting'; continue; }
            if (def.type === 'number') {
                const n = Number(value);
                if (!Number.isFinite(n)) { errors[key] = 'Must be a number'; continue; }
                if (def.min !== undefined && n < def.min) { errors[key] = `Minimum is ${def.min}`; continue; }
                if (def.max !== undefined && n > def.max) { errors[key] = `Maximum is ${def.max}`; continue; }
                toWrite[key] = String(n);
            } else if (def.type === 'boolean') {
                toWrite[key] = (value === true || value === 'true' || value === 1 || value === '1') ? 'true' : 'false';
            } else if (def.type === 'select') {
                if (!def.options?.includes(String(value))) { errors[key] = `Must be one of ${def.options?.join(', ')}`; continue; }
                toWrite[key] = String(value);
            } else {
                toWrite[key] = String(value ?? '').slice(0, 2000);
            }
        }
        if (Object.keys(toWrite).length) {
            setSettingRows(toWrite);
            cache = null;
        }
        return { changed: Object.keys(toWrite), errors };
    },

    reset(keys?: string[]) {
        const rows = getAllSettingRows();
        const targets = keys ?? Object.keys(rows);
        const writes: Record<string, string> = {};
        for (const k of targets) {
            const def = byKey.get(k);
            if (def) writes[k] = String(def.default);
        }
        setSettingRows(writes);
        cache = null;
    }
};

/** Resolves the provider/model/effort overrides into env for the provider layer. */
export const applyAiOverridesToEnv = () => {
    const provider = settings.get<string>('ai.provider');
    const model = settings.get<string>('ai.model').trim();
    const effort = settings.get<string>('ai.effort');
    if (provider !== 'env') process.env.AI_PROVIDER = provider; else if (process.env.AI_PROVIDER_ENV_DEFAULT) process.env.AI_PROVIDER = process.env.AI_PROVIDER_ENV_DEFAULT;
    if (model) { process.env.CLAUDE_CODE_MODEL = model; process.env.CLAUDE_MODEL = model; }
    else { if (process.env.CLAUDE_CODE_MODEL_ENV_DEFAULT) process.env.CLAUDE_CODE_MODEL = process.env.CLAUDE_CODE_MODEL_ENV_DEFAULT; if (process.env.CLAUDE_MODEL_ENV_DEFAULT) process.env.CLAUDE_MODEL = process.env.CLAUDE_MODEL_ENV_DEFAULT; }
    if (effort !== 'env') { process.env.CLAUDE_CODE_EFFORT = effort; process.env.CLAUDE_EFFORT = effort; }
    else { if (process.env.CLAUDE_CODE_EFFORT_ENV_DEFAULT !== undefined) process.env.CLAUDE_CODE_EFFORT = process.env.CLAUDE_CODE_EFFORT_ENV_DEFAULT; process.env.CLAUDE_EFFORT = process.env.CLAUDE_EFFORT_ENV_DEFAULT || ''; }
    process.env.CLAUDE_FAST_MODE = settings.get<boolean>('ai.fastMode') ? 'true' : 'false';
};

/** Call once at startup so .env values survive as the "env" fallback after admin overrides. */
export const snapshotEnvDefaults = () => {
    process.env.AI_PROVIDER_ENV_DEFAULT = process.env.AI_PROVIDER || 'claude-code';
    process.env.CLAUDE_CODE_MODEL_ENV_DEFAULT = process.env.CLAUDE_CODE_MODEL || 'sonnet';
    process.env.CLAUDE_MODEL_ENV_DEFAULT = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
    process.env.CLAUDE_CODE_EFFORT_ENV_DEFAULT = process.env.CLAUDE_CODE_EFFORT || '';
    process.env.CLAUDE_EFFORT_ENV_DEFAULT = process.env.CLAUDE_EFFORT || 'high';
};
