import { EventEmitter } from 'events';
import { fetchUpcomingGames, fetchEventMarkets } from './sportyBet';
import { upsertGames, upsertEventMarkets, getGamesNeedingMarkets, getGameById, markStartedGames, expireStartedPicks, pruneOldGames, pruneOldSlips, pruneInactiveOutcomes, checkpoint, invalidateStats } from './db';
import { settings } from './settings';
import { isMajorLeague } from './leagues';

/**
 * Background data jobs. Nothing here runs inside an HTTP request.
 *
 *  1. Fixture refresh (scheduled): bulk-pulls every upcoming game with the core markets.
 *  2. Market worker (continuous): fetches the full market catalogue game by game, soonest
 *     kick-off first, paced so SportyBet keeps answering. Games a user is looking at jump the queue.
 *
 * Both publish events on `dataEvents` so other parts of the app (slip pre-generation) can react.
 */

export const dataEvents = new EventEmitter();

export interface RefreshStatus {
    autoRefresh: boolean;
    updating: boolean;       // a manual or scheduled update is in progress (bulk or catalogue phase)
    phase: 'idle' | 'fixtures' | 'markets';
    progress: { done: number; total: number } | null;
    running: boolean;
    lastStartedAt: number | null;
    lastFinishedAt: number | null;
    lastSuccessAt: number | null;
    lastError: string | null;
    lastResult: { games: number; outcomes: number; pagesFetched: number; pagesFailed: number; durationMs: number } | null;
    nextRunAt: number | null;
    consecutiveFailures: number;
    markets: MarketWorkerStatus;
}

export interface MarketWorkerStatus {
    running: boolean;        // worker loop alive
    busy: boolean;           // currently fetching a batch
    queued: number;          // games still needing a catalogue (within the window)
    priorityQueued: number;  // user-requested games waiting
    processed: number;       // since start-up
    failed: number;
    outcomesWritten: number;
    lastBatchAt: number | null;
    lastError: string | null;
    ratePerMinute: number;   // recent throughput
}

const status: RefreshStatus = {
    autoRefresh: false, updating: false, phase: 'idle', progress: null,
    running: false, lastStartedAt: null, lastFinishedAt: null, lastSuccessAt: null,
    lastError: null, lastResult: null, nextRunAt: null, consecutiveFailures: 0,
    markets: { running: false, busy: false, queued: 0, priorityQueued: 0, processed: 0, failed: 0, outcomesWritten: 0, lastBatchAt: null, lastError: null, ratePerMinute: 0 }
};

export const getRefreshStatus = (): RefreshStatus => ({
    ...status,
    autoRefresh: settings.get<boolean>('fixtures.autoRefresh'),
    updating: status.running || draining,
    phase: status.running ? 'fixtures' : draining ? 'markets' : 'idle',
    progress: draining && drainTotal > 0 ? { done: Math.min(drainTotal, drainTotal - status.markets.queued), total: drainTotal } : null,
    markets: { ...status.markets }
});

// Manual-update state: after a bulk refresh the worker drains the whole catalogue queue once, then rests.
let draining = false;
let drainTotal = 0;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Runs `fn` over `items` with at most `limit` in flight. */
const mapLimit = async <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
    const results: R[] = new Array(items.length);
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i]); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
};

// ---------------------------------------------------------------------------
// 1. Fixture refresh
// ---------------------------------------------------------------------------

let timer: NodeJS.Timeout | null = null;
let inflight: Promise<RefreshStatus> | null = null;

/** Runs one refresh. Concurrent callers share the in-flight run instead of starting another. */
export const refreshFixtures = (reason: string = 'manual'): Promise<RefreshStatus> => {
    if (inflight) return inflight;
    inflight = (async () => {
        const started = Date.now();
        status.running = true;
        status.lastStartedAt = started;
        try {
            const horizon = settings.get<number>('fixtures.horizonDays');
            const markets = settings.get<string>('fixtures.markets');
            console.log(`📡 Refreshing fixtures (${reason}): ${horizon} day horizon, markets ${markets}`);

            const report = await fetchUpcomingGames(horizon, markets, false, settings.get<number>('fixtures.pageSize'));
            // Write in chunks and yield between them, so requests are not stalled behind one big transaction.
            const counts = { games: 0, outcomes: 0 };
            for (let i = 0; i < report.games.length; i += 100) {
                const c = upsertGames(report.games.slice(i, i + 100));
                counts.games += c.games; counts.outcomes += c.outcomes;
                await new Promise<void>(r => setImmediate(r));
            }
            const started_ = markStartedGames();
            const expired = expireStartedPicks();
            const pruned = pruneOldGames(settings.get<number>('fixtures.keepDays'));
            pruneOldSlips(settings.get<number>('slips.keepDays'));
            const prunedOutcomes = pruneInactiveOutcomes(24);
            const cp = checkpoint();
            invalidateStats();
            console.log(`🧹 Pruned ${pruned} old games, ${prunedOutcomes} dead outcomes · WAL ${(cp.walBytes / 1048576).toFixed(0)} MB after checkpoint${cp.busy > 0 ? ' (busy, will retry)' : ''}`);

            status.lastResult = { ...counts, pagesFetched: report.pagesFetched, pagesFailed: report.pagesFailed, durationMs: Date.now() - started };
            status.lastError = report.pagesFailed > 0 ? `${report.pagesFailed} page(s) failed; partial refresh` : null;
            status.lastSuccessAt = Date.now();
            status.consecutiveFailures = 0;
            console.log(`✅ Fixtures: ${counts.games} games, ${counts.outcomes} outcomes in ${status.lastResult.durationMs} ms (${started_} started, ${expired} picks expired, ${pruned} old games pruned)`);
            dataEvents.emit('refreshed', status.lastResult);
            startDrain(); // fetch catalogues for everything in the window, once
        } catch (e: any) {
            status.lastError = e.message || String(e);
            status.consecutiveFailures++;
            console.error(`❌ Fixture refresh failed (${status.consecutiveFailures}x): ${status.lastError}`);
        } finally {
            status.running = false;
            status.lastFinishedAt = Date.now();
            inflight = null;
            schedule();
        }
        return getRefreshStatus();
    })();
    return inflight;
};

/** (Re)arms the timer from the current settings, backing off after repeated failures. No timer when auto-refresh is off. */
const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    status.nextRunAt = null;
    if (!settings.get<boolean>('fixtures.autoRefresh')) return;
    const base = settings.get<number>('fixtures.refreshMinutes') * 60000;
    const delay = Math.min(base * Math.pow(2, Math.min(status.consecutiveFailures, 4)), 6 * 3600000);
    status.nextRunAt = Date.now() + delay;
    timer = setTimeout(() => { refreshFixtures('scheduled').catch(() => { /* logged inside */ }); }, delay);
    timer.unref?.();
};

export const rescheduleFixtures = () => { if (!inflight) schedule(); };

// ---------------------------------------------------------------------------
// 2. Market worker
// ---------------------------------------------------------------------------

let workerStopped = false;
let wake: (() => void) | null = null;
const priority: string[] = [];
const recent: number[] = []; // timestamps of recent completions, for the rate figure

/** Wakes the worker loop if it is sleeping. */
export const wakeMarketWorker = () => { if (wake) { const w = wake; wake = null; w(); } };

/** Tells the worker to fetch every missing or stale catalogue in the window, then stop. */
const needingMarkets = (withinMs: number, staleMs: number, limit: number) => {
    const rows = getGamesNeedingMarkets(withinMs, staleMs, settings.get<boolean>('fixtures.fullMarketsMajorOnly') ? 10000 : limit);
    const filtered = settings.get<boolean>('fixtures.fullMarketsMajorOnly') ? rows.filter(g => isMajorLeague(g.country, g.league)) : rows;
    return filtered.slice(0, limit);
};

const startDrain = () => {
    const hours = settings.get<number>('fixtures.fullMarketsHours');
    const stale = settings.get<number>('fixtures.fullMarketsStaleMinutes') * 60000;
    drainTotal = hours > 0 ? needingMarkets(hours * 3600000, stale, 10000).length : 0;
    draining = drainTotal > 0;
    status.markets.queued = drainTotal;
    wakeMarketWorker();
};

/** One-shot update: bulk fixtures, then full catalogues for everything in the window. Returns when the bulk phase is done. */
export const updateAllData = async (reason: string = 'button'): Promise<RefreshStatus> => {
    await refreshFixtures(reason);
    return getRefreshStatus();
};

/** Puts a game at the front of the queue (a user opened it). Returns false if nothing to do. */
export const requestMarkets = (gameId: string): boolean => {
    const game = getGameById(gameId);
    if (!game || game.status !== 0 || game.startTime <= Date.now()) return false;
    if (!priority.includes(gameId)) priority.push(gameId);
    status.markets.priorityQueued = priority.length;
    wakeMarketWorker();
    return true;
};

const fetchOne = async (gameId: string, includePlayers: boolean): Promise<void> => {
    try {
        const markets = await fetchEventMarkets(gameId, includePlayers);
        const n = upsertEventMarkets(gameId, markets);
        status.markets.processed++;
        status.markets.outcomesWritten += n;
        recent.push(Date.now());
        dataEvents.emit('game-markets', gameId);
    } catch (e: any) {
        status.markets.failed++;
        status.markets.lastError = e.message || String(e);
    }
};

const marketWorkerLoop = async () => {
    status.markets.running = true;
    let idleLogged = false;
    while (!workerStopped) {
        const hours = settings.get<number>('fixtures.fullMarketsHours');
        const stale = settings.get<number>('fixtures.fullMarketsStaleMinutes') * 60000;
        const includePlayers = settings.get<boolean>('fixtures.includePlayerMarkets');
        const concurrency = settings.get<number>('fixtures.concurrency');
        const batchSize = settings.get<number>('fixtures.enrichBatchSize');
        const pauseMs = settings.get<number>('fixtures.enrichPauseSeconds') * 1000;

        // User-requested games first; the rest of the queue only while an update is draining (or auto mode is on).
        const urgent = priority.splice(0, priority.length);
        const active = draining || settings.get<boolean>('fixtures.autoRefresh');
        const scheduled = active && hours > 0 ? needingMarkets(hours * 3600000, stale, batchSize) : [];
        status.markets.queued = active && hours > 0 ? needingMarkets(hours * 3600000, stale, 10000).length : 0;
        status.markets.priorityQueued = 0;
        const ids = [...new Set([...urgent, ...scheduled.map(g => g.id)])];

        if (ids.length === 0) {
            if (draining) {
                draining = false; drainTotal = 0;
                const cp = checkpoint();
                invalidateStats();
                console.log(`✅ Update complete: every game in the window has its full market catalogue · WAL ${(cp.walBytes / 1048576).toFixed(0)} MB`);
                dataEvents.emit('update-complete');
            }
            if (!idleLogged) { console.log('💤 Market worker idle'); idleLogged = true; }
            await new Promise<void>(resolve => { wake = resolve; setTimeout(resolve, 60000).unref?.(); });
            continue;
        }
        idleLogged = false;
        status.markets.busy = true;
        await mapLimit(ids, concurrency, id => fetchOne(id, includePlayers));
        status.markets.busy = false;
        status.markets.lastBatchAt = Date.now();
        const cutoff = Date.now() - 60000;
        while (recent.length && recent[0] < cutoff) recent.shift();
        status.markets.ratePerMinute = recent.length;
        dataEvents.emit('markets-batch', ids.length);
        if (status.markets.processed % 100 < ids.length) {
            console.log(`🔎 Markets: ${status.markets.processed} games done, ${status.markets.queued} queued, ${status.markets.ratePerMinute}/min, ${status.markets.failed} failed`);
        }
        // Breathe between batches so SportyBet does not start returning empty responses.
        if (urgent.length === 0) await sleep(pauseMs);
    }
    status.markets.running = false;
};

/** Synchronous single-game fetch, for callers that explicitly want to wait. */
export const enrichSingleGame = async (gameId: string): Promise<number> => {
    const markets = await fetchEventMarkets(gameId, settings.get<boolean>('fixtures.includePlayerMarkets'));
    return upsertEventMarkets(gameId, markets);
};

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export const startBackgroundJobs = (hasData: boolean) => {
    // With auto-refresh off, stored data is used as-is. The only automatic fetch is the very first one on an empty database.
    if (!hasData || settings.get<boolean>('fixtures.autoRefresh')) {
        setTimeout(() => refreshFixtures(hasData ? 'startup' : 'first run').catch(() => { /* logged inside */ }), 1500).unref?.();
    } else {
        console.log('📦 Using stored fixtures and markets. Press "Update Data" in the app to refresh.');
    }
    setTimeout(() => { marketWorkerLoop().catch(e => console.error('Market worker crashed:', e)); }, 3000).unref?.();
};

export const stopBackgroundJobs = () => {
    workerStopped = true;
    wakeMarketWorker();
    if (timer) clearTimeout(timer);
    timer = null;
};
