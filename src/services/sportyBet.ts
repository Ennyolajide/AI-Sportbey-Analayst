import axios from 'axios';

// TypeScript Interface: Defines the shape of the data we expect from the API.
// This ensures we don't accidentally try to access properties that don't exist.
export interface Match {
    id: string;
    homeTeam: string;
    awayTeam: string;
    status: number; // 0 Usually means pre-match
    startTime: number;
    marketName: string;
    outcomeName: string;
    marketId: string;
    outcomeId: string;
    specifier: string | null;
    odds: number;
    probability: number;
}

import { execSync } from 'child_process';

/**
 * Service to interact with SportyBet API.
 */
export const fetchShareCode = async (shareCode: string): Promise<Match[]> => {
    const url = `https://www.sportybet.com/api/ng/orders/share/${shareCode}`;

    try {
        console.log(`📡 Fetching ${shareCode} via curl bridge...`);
        
        // Using curl to bypass Axios TLS fingerprinting which CloudFront blocks
        const curlCommand = `curl -s -H "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36" -H "Referer: https://www.sportybet.com/ng/" -H "clientid: web" -H "operid: 2" -H "platform: web" -H "Accept: application/json" "${url}"`;
        
        const output = execSync(curlCommand).toString();
        const data = JSON.parse(output);

        if (!data || !data.data || !data.data.outcomes) {
            console.warn('Invalid API response structure or code not found:', data.message || 'Unknown error');
            return [];
        }

        const rawMatches = data.data.outcomes;
        console.log('📦 Raw Outcomes from SportyBet:', JSON.stringify(rawMatches, null, 2));

        const processedMatches: Match[] = rawMatches.map((match: any) => {
            const market = match.markets?.[0];
            const outcome = market?.outcomes?.[0];

            return {
                id: match.eventId,
                homeTeam: match.homeTeamName,
                awayTeam: match.awayTeamName,
                status: match.status,
                startTime: match.estimateStartTime,
                marketName: market?.desc || 'Unknown Market',
                outcomeName: outcome?.desc || 'Unknown Outcome',
                marketId: market?.id || '',
                outcomeId: outcome?.id || '',
                specifier: market?.specifier || null,
                odds: parseFloat(outcome?.odds || '0'),
                probability: parseFloat(outcome?.probability || '0')
            };
        });

        return processedMatches.filter((m: Match) => [0, 1].includes(m.status));

    } catch (error: any) {
        console.error(`❌ Error fetching share code ${shareCode}:`, error.message);
        return [];
    }
};

export const shareSelections = async (
    selections: { eventId: string, marketId: string, outcomeId: string, specifier: string | null }[],
    retryOnFailure: boolean = true
): Promise<{ shareCode: string, shareURL: string, droppedCount: number } | null> => {
    const url = 'https://www.sportybet.com/api/ng/orders/share';
    const cookies = process.env.SPORTYBET_COOKIES || '';

    try {
        const formattedSelections = selections.map(s => ({
            eventId: s.eventId,
            marketId: s.marketId,
            specifier: s.specifier || null,
            outcomeId: s.outcomeId
        }));

        const payload = JSON.stringify({ selections: formattedSelections });
        
        const headers = [
            "-H 'accept: */*'",
            "-H 'clientid: web'",
            "-H 'content-type: application/json;charset=UTF-8'",
            "-H 'operid: 2'",
            "-H 'platform: web'",
            "-H 'user-agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36'"
        ];

        let curlCommand = `curl -s -X POST "${url}" ${headers.join(' ')}`;
        if (cookies) curlCommand += ` -b '${cookies.replace(/'/g, "'\\''")}'`;
        curlCommand += ` --data-raw '${payload}'`;

        const output = execSync(curlCommand).toString();
        const data = JSON.parse(output);

        if (data.bizCode === 10000 && data.data) {
            return {
                shareCode: data.data.shareCode,
                shareURL: data.data.shareURL,
                droppedCount: 0
            };
        }

        // --- SMART RECOVERY ---
        // If we fail because of "invalid event data" or "no market", and we haven't already retried
        if (retryOnFailure && selections.length > 0) {
            console.warn(`⚠️ Booking failed (${data.message}). Identifying unavailable markets...`);
            
            const validSelections = [];
            let droppedCount = 0;

            // Test each selection individually to find the dead ones
            for (const selection of selections) {
                const subResult = await shareSelections([selection], false); // Don't recurse infinitely
                if (subResult) {
                    validSelections.push(selection);
                } else {
                    console.log(`❌ Dropping unavailable market: ${selection.eventId}`);
                    droppedCount++;
                }
            }

            if (validSelections.length > 0) {
                console.log(`🔄 Retrying with ${validSelections.length} valid selections...`);
                const retryResult = await shareSelections(validSelections, false);
                if (retryResult) {
                    return { ...retryResult, droppedCount };
                }
            }
        }

        console.error('SportyBet Share Error:', data.message || 'Unknown error');
        return null;
    } catch (error: any) {
        console.error('❌ Error sharing selections:', error.message);
        return null;
    }
};

// ---------------------------------------------------------------------------
// Upcoming fixtures
// ---------------------------------------------------------------------------

import { execFile } from 'child_process';

export interface GameOutcome {
    outcomeId: string;
    name: string;
    odds: number;
    probability: number;
}

export interface GameMarket {
    marketId: string;
    marketName: string;
    specifier: string | null;
    group?: string;      // Main | Goals | Half | Combo | Bookings | Corners | Players | Minutes | Match | Teams | Other
    outcomes: GameOutcome[];
}

export interface Game {
    id: string;
    homeTeam: string;
    awayTeam: string;
    league: string;
    country: string;
    startTime: number;
    status: number;
    markets: GameMarket[];
}

/** One bettable outcome pulled out of a game, ready to be ranked. */
export interface CandidatePick {
    id: string;          // unique per outcome: eventId|marketId|specifier|outcomeId
    eventId: string;
    homeTeam: string;
    awayTeam: string;
    league: string;
    startTime: number;
    marketId: string;
    marketName: string;
    specifier: string | null;
    outcomeId: string;
    outcomeName: string;
    odds: number;
    probability: number;
    edge: number;        // probability - 1/odds. Always negative with bookmaker probabilities; less negative = fairer price.
    marketGroup?: string;
}

/** Group for markets that arrive from the bulk feed, which carries no group field. From SportyBet's own catalogue. */
export const MARKET_GROUPS: Record<string, string> = {
    '1': 'Main', '8': 'Main', '10': 'Main', '11': 'Main', '12': 'Main', '13': 'Main', '14': 'Main', '16': 'Main', '18': 'Main', '26': 'Main', '29': 'Main', '47': 'Main', '900053': 'Main',
    '19': 'Goals', '20': 'Goals', '27': 'Goals', '28': 'Goals', '31': 'Goals', '32': 'Goals', '56': 'Goals', '57': 'Goals', '69': 'Goals', '70': 'Goals', '74': 'Goals', '75': 'Goals', '76': 'Goals', '77': 'Goals', '91': 'Goals', '92': 'Goals', '94': 'Goals', '95': 'Goals', '96': 'Goals', '97': 'Goals', '900041': 'Goals',
    '48': 'Half', '49': 'Half', '50': 'Half', '51': 'Half', '52': 'Half', '60': 'Half', '61': 'Half', '62': 'Half', '63': 'Half', '64': 'Half', '65': 'Half', '66': 'Half', '68': 'Half', '78': 'Half', '79': 'Half', '83': 'Half', '85': 'Half', '86': 'Half', '88': 'Half', '90': 'Half', '542': 'Half', '543': 'Half', '544': 'Half', '545': 'Half', '900027': 'Half', '900029': 'Half', '900030': 'Half', '900031': 'Half', '900032': 'Half', '900054': 'Half', '900055': 'Half',
    '33': 'Combo', '34': 'Combo', '35': 'Combo', '36': 'Combo', '37': 'Combo', '546': 'Combo', '547': 'Combo', '900036': 'Combo', '900037': 'Combo', '900038': 'Combo', '900042': 'Combo', '900043': 'Combo', '900052': 'Combo',
    '136': 'Bookings', '138': 'Bookings', '139': 'Bookings', '146': 'Bookings', '147': 'Bookings', '148': 'Bookings', '900304': 'Bookings', '900305': 'Bookings', '900311': 'Bookings', '900312': 'Bookings',
    '162': 'Corners', '163': 'Corners', '165': 'Corners', '166': 'Corners', '170': 'Corners', '171': 'Corners', '172': 'Corners', '900300': 'Corners', '900301': 'Corners',
};
export const groupForMarket = (id: string, fallback: string = 'Other') => MARKET_GROUPS[id] || (parseInt(id) >= 800000 && parseInt(id) < 900000 ? 'Players' : fallback);

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36';
const FOOTBALL = 'sr:sport:1';
const PAGE_SIZE = 100;
const MAX_PAGES = 60;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const curlJsonOnce = (url: string): Promise<any> => new Promise((resolve, reject) => {
    const args = [
        '-s', '--max-time', '30', '--compressed', '-w', '\n__HTTP__%{http_code}',
        '-H', `User-Agent: ${BROWSER_UA}`,
        '-H', 'Referer: https://www.sportybet.com/ng/',
        '-H', 'clientid: web', '-H', 'operid: 2', '-H', 'platform: web',
        '-H', 'Accept: application/json',
        url
    ];
    execFile('curl', args, { maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
        if (error) return reject(error);
        const raw = stdout.toString();
        const marker = raw.lastIndexOf('\n__HTTP__');
        const httpCode = marker >= 0 ? raw.slice(marker + 9).trim() : '?';
        const text = marker >= 0 ? raw.slice(0, marker) : raw;
        try { resolve(JSON.parse(text)); }
        catch {
            if (/^\s*<html/i.test(text)) return resolve({ __html: true, message: `gateway timeout (HTTP ${httpCode})` });
            reject(new Error(`SportyBet returned non-JSON output (HTTP ${httpCode}, ${text.length} bytes)`));
        }
    });
});

/** curl with retries and exponential backoff; SportyBet drops requests (empty HTTP 202) when polled quickly. */
export const curlJson = async (url: string, attempts: number = 3, baseDelayMs: number = 500): Promise<any> => {
    let lastError: any;
    for (let i = 0; i < attempts; i++) {
        try { return await curlJsonOnce(url); }
        catch (e) { lastError = e; await sleep(baseDelayMs * Math.pow(2, i) + Math.random() * 300); }
    }
    throw lastError;
};

const toGame = (ev: any, tournament: any): Game => ({
    id: ev.eventId,
    homeTeam: ev.homeTeamName,
    awayTeam: ev.awayTeamName,
    league: tournament.name,
    country: tournament.categoryName,
    startTime: ev.estimateStartTime,
    status: ev.status,
    markets: (ev.markets || [])
        .filter((m: any) => m.status === 0)
        .map((m: any): GameMarket => ({
            marketId: String(m.id),
            marketName: m.desc,
            specifier: m.specifier || null,
            group: m.group || groupForMarket(String(m.id)),
            outcomes: (m.outcomes || [])
                .filter((o: any) => o.isActive === 1)
                .map((o: any): GameOutcome => ({
                    outcomeId: String(o.id),
                    name: o.desc,
                    odds: parseFloat(o.odds),
                    probability: parseFloat(o.probability)
                }))
        }))
});

export interface FetchReport {
    games: Game[];
    pagesFetched: number;
    pagesFailed: number;
    totalListed: number;
}

/**
 * Fetches every upcoming football game SportyBet lists within `horizonDays`, with the given markets.
 * Pages are not time-sorted, so every page is read; a failed page is skipped rather than aborting the run.
 */
export const fetchUpcomingGames = async (horizonDays: number, markets: string = '1,18,10,29', onlyToday: boolean = false, pageSize: number = PAGE_SIZE): Promise<FetchReport> => {
    const cutoff = Date.now() + horizonDays * 86400000;
    const games: Game[] = [];
    const seen = new Set<string>();
    let pagesFetched = 0, pagesFailed = 0, totalListed = 0;
    let size = Math.max(5, Math.min(100, pageSize));
    let offset = 0; // events consumed so far, so a page-size change keeps its place

    for (let i = 0; i < MAX_PAGES * 4; i++) {
        const page = Math.floor(offset / size) + 1;
        const url = `https://www.sportybet.com/api/ng/factsCenter/pcUpcomingEvents?sportId=${encodeURIComponent(FOOTBALL)}&marketId=${encodeURIComponent(markets)}&pageSize=${size}&pageNum=${page}&option=1${onlyToday ? '&todayGames=true' : ''}`;
        let data: any;
        try {
            data = await curlJson(url, 2);
        } catch (e: any) {
            pagesFailed++;
            console.warn(`⚠️ SportyBet page ${page} (size ${size}) failed: ${e.message}`);
            if (pagesFailed >= 4) break;
            continue;
        }
        // The bookmaker answers heavy requests with an HTML 504 page; shrink the page and retry.
        if (data?.__html || (data?.bizCode !== 10000 && !data?.data)) {
            if (size > 5) { size = Math.max(5, Math.floor(size / 2)); offset = Math.floor(offset / size) * size; console.warn(`⚠️ SportyBet rejected page size; retrying with ${size}`); continue; }
            throw new Error(`SportyBet fixtures error: ${data?.message || 'unknown'}`);
        }
        pagesFetched++;
        totalListed = data.data.totalNum || totalListed;

        let listed = 0;
        for (const t of data.data.tournaments || []) {
            for (const ev of t.events || []) {
                listed++;
                if (seen.has(ev.eventId)) continue;
                seen.add(ev.eventId);
                if (ev.estimateStartTime <= cutoff) games.push(toGame(ev, t));
            }
        }
        offset += size;
        if (listed === 0 || seen.size >= totalListed) break;
    }

    games.sort((a, b) => a.startTime - b.startTime);
    return { games, pagesFetched, pagesFailed, totalListed };
};

const parseEventMarkets = (data: any, includePlayers: boolean): GameMarket[] =>
    (data?.data?.markets || [])
        .filter((m: any) => (includePlayers || m.group !== 'Players') && (m.outcomes || []).some((o: any) => o.isActive === 1))
        .map((m: any): GameMarket => ({
            marketId: String(m.id),
            marketName: m.desc,
            specifier: m.specifier || null,
            group: m.group || groupForMarket(String(m.id)),
            outcomes: (m.outcomes || [])
                .filter((o: any) => o.isActive === 1)
                .map((o: any): GameOutcome => ({ outcomeId: String(o.id), name: o.desc, odds: parseFloat(o.odds), probability: parseFloat(o.probability) }))
        }));

/**
 * Every market SportyBet offers for one event. The site exposes two catalogues per game:
 * productId=3 is the broad one (~300 markets incl. corners, bookings, team stats) and productId=1
 * adds a few others (correct score, player lists). Both are fetched and merged. About 0.4 s per game.
 */
export const fetchEventMarkets = async (eventId: string, includePlayers: boolean = false): Promise<GameMarket[]> => {
    const url = (pid: number) => `https://www.sportybet.com/api/ng/factsCenter/event?eventId=${encodeURIComponent(eventId)}&productId=${pid}`;
    const [broad, extra] = await Promise.all([curlJson(url(3), 4, 800), curlJson(url(1), 3, 800).catch(() => null)]);
    if (broad?.bizCode !== 10000 || !broad.data) throw new Error(`SportyBet event error: ${broad?.message || 'unknown'}`);
    const merged = new Map<string, GameMarket>();
    for (const m of parseEventMarkets(broad, includePlayers)) merged.set(`${m.marketId}|${m.specifier || ''}`, m);
    if (extra?.bizCode === 10000) {
        for (const m of parseEventMarkets(extra, includePlayers)) {
            const key = `${m.marketId}|${m.specifier || ''}`;
            if (!merged.has(key)) merged.set(key, m);
        }
    }
    return [...merged.values()];
};
