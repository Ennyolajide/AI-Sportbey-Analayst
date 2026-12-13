import Database from 'better-sqlite3';
import path from 'path';
import type { Game, GameMarket, CandidatePick } from './sportyBet';

/**
 * SQLite data layer.
 *
 * Tuned for a single-process server: WAL journal so reads never block writes, NORMAL sync
 * (durable across process crashes, trades a little durability on OS crash for speed),
 * a busy timeout instead of immediate SQLITE_BUSY errors, and indexes on every hot path.
 */

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'picks.db');
const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');
db.pragma('cache_size = -32000');   // 32 MB page cache
db.pragma('temp_store = MEMORY');
// Keep the write-ahead log small: checkpoint often and truncate the file once it is folded in.
// Without this the log grew past 2 GB after a few full updates and every read crawled through it.
db.pragma('wal_autocheckpoint = 1000');
db.pragma('journal_size_limit = 67108864'); // 64 MB

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    passwordHash TEXT NOT NULL,
    isVerified INTEGER DEFAULT 0,
    verificationCode TEXT,
    isAdmin INTEGER DEFAULT 0,
    firstName TEXT,
    lastName TEXT,
    gender TEXT,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    lastCodeSentAt INTEGER DEFAULT 0,
    prefMinOdds REAL DEFAULT 1.15,
    prefMaxRisk TEXT DEFAULT 'medium',
    prefMarketFocus TEXT DEFAULT 'all',
    prefMinConfidence REAL DEFAULT 0.70
  );

  CREATE TABLE IF NOT EXISTS picks (
    id TEXT PRIMARY KEY,
    homeTeam TEXT NOT NULL,
    awayTeam TEXT NOT NULL,
    marketName TEXT NOT NULL,
    outcomeName TEXT NOT NULL,
    odds REAL NOT NULL,
    probability REAL NOT NULL,
    status INTEGER DEFAULT 0,
    startTime INTEGER,
    userId TEXT,
    specifier TEXT,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS analyses (
    shareCode TEXT PRIMARY KEY,
    matchesJson TEXT NOT NULL,
    riskReport TEXT NOT NULL,
    userId TEXT,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Every fixture we have seen from the bookmaker, refreshed on a schedule.
  CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    homeTeam TEXT NOT NULL,
    awayTeam TEXT NOT NULL,
    league TEXT,
    country TEXT,
    startTime INTEGER NOT NULL,
    status INTEGER DEFAULT 0,
    sportId TEXT DEFAULT 'sr:sport:1',
    firstSeenAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  );

  -- Every bettable outcome of every market we track, with the latest odds and probability.
  CREATE TABLE IF NOT EXISTS outcomes (
    id TEXT PRIMARY KEY,
    gameId TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    marketId TEXT NOT NULL,
    marketName TEXT NOT NULL,
    specifier TEXT,
    outcomeId TEXT NOT NULL,
    outcomeName TEXT NOT NULL,
    odds REAL NOT NULL,
    probability REAL NOT NULL,
    isActive INTEGER DEFAULT 1,
    updatedAt INTEGER NOT NULL
  );

  -- Admin-configurable settings (see services/settings.ts for the schema and defaults).
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updatedAt INTEGER NOT NULL
  );

  -- Generated accumulator slips, so every option the system produced is kept.
  CREATE TABLE IF NOT EXISTS slips (
    id TEXT PRIMARY KEY,
    userId TEXT,
    rangeKey TEXT,
    strategy TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    legsJson TEXT NOT NULL,
    legCount INTEGER NOT NULL,
    totalOdds REAL NOT NULL,
    winProbability REAL NOT NULL,
    riskLevel TEXT,
    targetOdds REAL,
    createdAt INTEGER NOT NULL
  );

  -- One row per AI scout run.
  CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY,
    userId TEXT,
    rangeKey TEXT,
    settingsJson TEXT,
    overview TEXT,
    pickCount INTEGER DEFAULT 0,
    candidates INTEGER DEFAULT 0,
    model TEXT,
    durationMs INTEGER,
    createdAt INTEGER NOT NULL
  );
`);

// Additive migrations for databases created by older versions. Failures mean the column exists.
const migrations: { table: string; column: string; type: string }[] = [
    { table: 'picks', column: 'marketId', type: 'TEXT' },
    { table: 'picks', column: 'outcomeId', type: 'TEXT' },
    { table: 'picks', column: 'status', type: 'INTEGER DEFAULT 0' },
    { table: 'picks', column: 'startTime', type: 'INTEGER' },
    { table: 'picks', column: 'userId', type: 'TEXT' },
    { table: 'picks', column: 'specifier', type: 'TEXT' },
    { table: 'picks', column: 'eventId', type: 'TEXT' },
    { table: 'picks', column: 'league', type: 'TEXT' },
    { table: 'picks', column: 'reason', type: 'TEXT' },
    { table: 'picks', column: 'riskLevel', type: 'TEXT' },
    { table: 'picks', column: 'source', type: 'TEXT' },
    { table: 'picks', column: 'scanId', type: 'TEXT' },
    { table: 'picks', column: 'result', type: 'TEXT' },
    { table: 'analyses', column: 'userId', type: 'TEXT' },
    { table: 'analyses', column: 'recommendationsJson', type: 'TEXT' },
    { table: 'analyses', column: 'recShareCode', type: 'TEXT' },
    { table: 'analyses', column: 'recShareURL', type: 'TEXT' },
    { table: 'analyses', column: 'recUpdatedAt', type: 'INTEGER' },
    { table: 'users', column: 'lastCodeSentAt', type: 'INTEGER DEFAULT 0' },
    { table: 'users', column: 'firstName', type: 'TEXT' },
    { table: 'users', column: 'lastName', type: 'TEXT' },
    { table: 'users', column: 'gender', type: 'TEXT' },
    { table: 'users', column: 'prefMinOdds', type: 'REAL DEFAULT 1.15' },
    { table: 'users', column: 'prefMaxRisk', type: 'TEXT DEFAULT "medium"' },
    { table: 'users', column: 'prefMarketFocus', type: 'TEXT DEFAULT "all"' },
    { table: 'users', column: 'prefMinConfidence', type: 'REAL DEFAULT 0.70' },
    { table: 'users', column: 'verificationExpiresAt', type: 'INTEGER DEFAULT 0' },
    { table: 'users', column: 'lastLoginAt', type: 'INTEGER DEFAULT 0' },
    { table: 'users', column: 'failedLogins', type: 'INTEGER DEFAULT 0' },
    { table: 'users', column: 'lockedUntil', type: 'INTEGER DEFAULT 0' },
    { table: 'outcomes', column: 'marketGroup', type: "TEXT DEFAULT 'Main'" },
    { table: 'games', column: 'marketsRefreshedAt', type: 'INTEGER DEFAULT 0' },
    { table: 'games', column: 'marketCount', type: 'INTEGER DEFAULT 0' },
    { table: 'slips', column: 'analysis', type: 'TEXT' },
    { table: 'slips', column: 'analyzedAt', type: 'INTEGER' },
];
for (const m of migrations) {
    try { db.exec(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.type}`); } catch { /* exists */ }
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_picks_start_status ON picks(status, startTime, probability);
  CREATE INDEX IF NOT EXISTS idx_picks_user ON picks(userId, status, startTime);
  CREATE INDEX IF NOT EXISTS idx_picks_event ON picks(eventId);
  CREATE INDEX IF NOT EXISTS idx_analyses_user ON analyses(userId, createdAt);
  CREATE INDEX IF NOT EXISTS idx_games_start ON games(startTime, status);
  CREATE INDEX IF NOT EXISTS idx_games_league ON games(country, league);
  CREATE INDEX IF NOT EXISTS idx_outcomes_game ON outcomes(gameId);
  CREATE INDEX IF NOT EXISTS idx_outcomes_prob ON outcomes(isActive, probability);
  CREATE INDEX IF NOT EXISTS idx_scans_created ON scans(createdAt);
  CREATE INDEX IF NOT EXISTS idx_slips_created ON slips(rangeKey, createdAt);
  CREATE INDEX IF NOT EXISTS idx_outcomes_group ON outcomes(gameId, marketGroup);
  CREATE INDEX IF NOT EXISTS idx_outcomes_market ON outcomes(marketId);
  CREATE INDEX IF NOT EXISTS idx_outcomes_inactive ON outcomes(isActive, updatedAt);
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
`);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PickEntry {
    id: string;
    homeTeam: string;
    awayTeam: string;
    marketName: string;
    outcomeName: string;
    marketId: string;
    outcomeId: string;
    specifier: string | null;
    odds: number;
    probability: number;
    status: number;
    startTime: number;
    userId?: string;
    eventId?: string;    // SportyBet event id (id may be a composite key for scanned picks)
    league?: string;
    reason?: string;     // AI justification, for scanned picks
    riskLevel?: string;  // Low | Medium | High
    source?: string;     // 'share' (from a share code) or 'scan' (daily scout)
    scanId?: string;
    result?: string;     // won | lost | void, once settled
}

export interface UserEntry {
    id: string;
    email: string;
    passwordHash: string;
    isVerified: number;
    verificationCode?: string;
    isAdmin: number;
    firstName?: string;
    lastName?: string;
    gender?: string;
    createdAt?: string;
    lastCodeSentAt?: number;
    prefMinOdds?: number;
    prefMaxRisk?: string;
    prefMarketFocus?: string;
    prefMinConfidence?: number;
    verificationExpiresAt?: number;
    lastLoginAt?: number;
    failedLogins?: number;
    lockedUntil?: number;
}

export interface ScanRecord {
    id: string;
    userId?: string;
    rangeKey: string;
    settingsJson: string;
    overview: string;
    pickCount: number;
    candidates: number;
    model?: string;
    durationMs?: number;
    createdAt: number;
}

// ---------------------------------------------------------------------------
// Users & auth
// ---------------------------------------------------------------------------

const stmts = {
    userByEmail: db.prepare(`SELECT * FROM users WHERE email = ?`),
    userById: db.prepare(`SELECT * FROM users WHERE id = ?`),
};

export const saveUser = (user: UserEntry) => {
    db.prepare(`
        INSERT OR REPLACE INTO users (id, email, passwordHash, isVerified, verificationCode, isAdmin, firstName, lastName, gender,
                                      prefMinOdds, prefMaxRisk, prefMarketFocus, prefMinConfidence, lastCodeSentAt, verificationExpiresAt)
        VALUES (@id, @email, @passwordHash, @isVerified, @verificationCode, @isAdmin, @firstName, @lastName, @gender,
                @prefMinOdds, @prefMaxRisk, @prefMarketFocus, @prefMinConfidence, @lastCodeSentAt, @verificationExpiresAt)
    `).run({
        ...user,
        verificationCode: user.verificationCode ?? null,
        firstName: user.firstName ?? null,
        lastName: user.lastName ?? null,
        gender: user.gender ?? null,
        prefMinOdds: user.prefMinOdds ?? 1.15,
        prefMaxRisk: user.prefMaxRisk ?? 'medium',
        prefMarketFocus: user.prefMarketFocus ?? 'all',
        prefMinConfidence: user.prefMinConfidence ?? 0.70,
        lastCodeSentAt: user.lastCodeSentAt ?? 0,
        verificationExpiresAt: user.verificationExpiresAt ?? 0
    });
};

export const getUserByEmail = (email: string): UserEntry | null =>
    (stmts.userByEmail.get(email) as UserEntry) || null;

export const getUserById = (id: string): UserEntry | null =>
    (stmts.userById.get(id) as UserEntry) || null;

export const updateVerificationStatus = (userId: string, isVerified: boolean) => {
    db.prepare(`UPDATE users SET isVerified = ?, verificationCode = NULL, verificationExpiresAt = 0 WHERE id = ?`)
      .run(isVerified ? 1 : 0, userId);
};

export const updateVerificationCode = (userId: string, code: string, expiresAt: number) => {
    db.prepare(`UPDATE users SET verificationCode = ?, lastCodeSentAt = ?, verificationExpiresAt = ? WHERE id = ?`)
      .run(code, Date.now(), expiresAt, userId);
};

export const recordLoginFailure = (userId: string, maxFailures: number, lockoutMs: number): { locked: boolean; lockedUntil: number } => {
    const user = getUserById(userId);
    const failures = (user?.failedLogins || 0) + 1;
    const lockedUntil = failures >= maxFailures ? Date.now() + lockoutMs : 0;
    db.prepare(`UPDATE users SET failedLogins = ?, lockedUntil = ? WHERE id = ?`)
      .run(lockedUntil ? 0 : failures, lockedUntil, userId);
    return { locked: lockedUntil > 0, lockedUntil };
};

export const recordLoginSuccess = (userId: string) => {
    db.prepare(`UPDATE users SET failedLogins = 0, lockedUntil = 0, lastLoginAt = ? WHERE id = ?`).run(Date.now(), userId);
};

export const updateUserSettings = (userId: string, settings: { prefMinOdds: number, prefMaxRisk: string, prefMarketFocus: string, prefMinConfidence: number }) => {
    db.prepare(`
        UPDATE users SET prefMinOdds = ?, prefMaxRisk = ?, prefMarketFocus = ?, prefMinConfidence = ? WHERE id = ?
    `).run(settings.prefMinOdds, settings.prefMaxRisk, settings.prefMarketFocus, settings.prefMinConfidence, userId);
};

export const setUserFlags = (userId: string, flags: { isAdmin?: boolean; isVerified?: boolean; unlock?: boolean }) => {
    if (flags.isAdmin !== undefined) db.prepare(`UPDATE users SET isAdmin = ? WHERE id = ?`).run(flags.isAdmin ? 1 : 0, userId);
    if (flags.isVerified !== undefined) db.prepare(`UPDATE users SET isVerified = ? WHERE id = ?`).run(flags.isVerified ? 1 : 0, userId);
    if (flags.unlock) db.prepare(`UPDATE users SET failedLogins = 0, lockedUntil = 0 WHERE id = ?`).run(userId);
};

export const getAllUsers = () =>
    db.prepare(`
        SELECT u.id, u.email, u.firstName, u.lastName, u.isVerified, u.isAdmin, u.createdAt, u.lastLoginAt, u.lockedUntil,
               (SELECT COUNT(*) FROM analyses a WHERE a.userId = u.id) AS analyses,
               (SELECT COUNT(*) FROM picks p WHERE p.userId = u.id) AS picks
        FROM users u ORDER BY u.createdAt DESC
    `).all();

// ---------------------------------------------------------------------------
// Picks & analyses
// ---------------------------------------------------------------------------

export const saveTopPicks = (picks: PickEntry[], userId?: string) => {
    const insert = db.prepare(`
        INSERT INTO picks (id, homeTeam, awayTeam, marketName, outcomeName, marketId, outcomeId, specifier, odds, probability, status, startTime, userId, eventId, league, reason, riskLevel, source, scanId)
        VALUES (@id, @homeTeam, @awayTeam, @marketName, @outcomeName, @marketId, @outcomeId, @specifier, @odds, @probability, @status, @startTime, @userId, @eventId, @league, @reason, @riskLevel, @source, @scanId)
        ON CONFLICT(id) DO UPDATE SET
            odds = excluded.odds, probability = excluded.probability,
            reason = COALESCE(excluded.reason, picks.reason), riskLevel = COALESCE(excluded.riskLevel, picks.riskLevel),
            scanId = COALESCE(excluded.scanId, picks.scanId), userId = COALESCE(picks.userId, excluded.userId)
    `);
    const insertMany = db.transaction((entries: PickEntry[]) => {
        for (const entry of entries) {
            insert.run({
                ...entry,
                specifier: entry.specifier ?? null,
                userId: userId || null,
                eventId: entry.eventId || entry.id,
                league: entry.league || null,
                reason: entry.reason || null,
                riskLevel: entry.riskLevel || null,
                source: entry.source || 'share',
                scanId: entry.scanId || null
            });
        }
    });
    insertMany(picks);
};

const pickQuery = (where: string, params: any[], limit: number, minConfidence: number, startTime?: number, endTime?: number) => {
    let query = `SELECT * FROM picks WHERE ${where} AND status = 0 AND (probability >= ? OR source = 'scan')`;
    params.push(minConfidence);
    query += startTime ? ` AND startTime >= ?` : ` AND startTime > ?`;
    params.push(startTime || Date.now());
    if (endTime) { query += ` AND startTime <= ?`; params.push(endTime); }
    query += ` ORDER BY (source = 'scan') DESC, probability DESC, createdAt DESC LIMIT ?`;
    params.push(limit);
    return db.prepare(query).all(...params) as PickEntry[];
};

export const getGlobalTopPicks = (limit: number = 100, minConfidence: number = 0.70, startTime?: number, endTime?: number): PickEntry[] =>
    pickQuery('1 = 1', [], limit, minConfidence, startTime, endTime);

export const getUserTopPicks = (userId: string, limit: number = 100, startTime?: number, endTime?: number): PickEntry[] => {
    const user = getUserById(userId);
    return pickQuery('userId = ?', [userId], limit, user?.prefMinConfidence ?? 0.70, startTime, endTime);
};

/** Marks picks whose game has kicked off so they drop out of the live pools. */
export const expireStartedPicks = (): number =>
    db.prepare(`UPDATE picks SET status = 1 WHERE status = 0 AND startTime <= ?`).run(Date.now()).changes;

export interface RecommendedSlip {
    legs: any[];
    skipped: any[];
    totalOdds: number;
    winProbability: number;
    slipVerdict: string;
    aiUsed: boolean;
    model: string;
    shareCode?: string | null;
    shareURL?: string | null;
    droppedCount?: number;
    bookingError?: string | null;
    updatedAt?: number;
}

export const getAnalysisRecord = (shareCode: string) => {
    const row = db.prepare(`SELECT * FROM analyses WHERE shareCode = ?`).get(shareCode) as any;
    if (!row) return null;
    let recommended: RecommendedSlip | null = null;
    if (row.recommendationsJson) {
        try { recommended = { ...JSON.parse(row.recommendationsJson), shareCode: row.recShareCode, shareURL: row.recShareURL, updatedAt: row.recUpdatedAt }; } catch { /* ignore */ }
    }
    return { shareCode: row.shareCode, matches: JSON.parse(row.matchesJson), riskReport: row.riskReport, userId: row.userId, createdAt: row.createdAt, recommended };
};

export const saveRecommendedSlip = (shareCode: string, rec: RecommendedSlip) => {
    const { shareCode: code, shareURL, updatedAt, ...rest } = rec;
    db.prepare(`UPDATE analyses SET recommendationsJson = ?, recShareCode = ?, recShareURL = ?, recUpdatedAt = ? WHERE shareCode = ?`)
      .run(JSON.stringify(rest), code || null, shareURL || null, Date.now(), shareCode);
};

export const getUserAnalysisHistory = (userId: string): any[] =>
    (db.prepare(`SELECT * FROM analyses WHERE userId = ? ORDER BY createdAt DESC LIMIT 200`).all(userId) as any[])
        .map(row => ({ shareCode: row.shareCode, matches: JSON.parse(row.matchesJson), riskReport: row.riskReport, createdAt: row.createdAt }));

export const saveAnalysisRecord = (shareCode: string, matches: any[], riskReport: string, userId?: string) => {
    db.prepare(`
        INSERT OR REPLACE INTO analyses (shareCode, matchesJson, riskReport, userId, createdAt)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(shareCode, JSON.stringify(matches), riskReport, userId || null);
};

// ---------------------------------------------------------------------------
// Games & outcomes
// ---------------------------------------------------------------------------

const outcomeKey = (gameId: string, marketId: string, specifier: string | null, outcomeId: string) =>
    `${gameId}|${marketId}|${specifier || ''}|${outcomeId}`;

/** Upserts a batch of games and all their outcomes in one transaction. Returns counts. */
export const upsertGames = (games: Game[]): { games: number; outcomes: number } => {
    const now = Date.now();
    const upGame = db.prepare(`
        INSERT INTO games (id, homeTeam, awayTeam, league, country, startTime, status, firstSeenAt, updatedAt)
        VALUES (@id, @homeTeam, @awayTeam, @league, @country, @startTime, @status, @now, @now)
        ON CONFLICT(id) DO UPDATE SET
            homeTeam = excluded.homeTeam, awayTeam = excluded.awayTeam, league = excluded.league, country = excluded.country,
            startTime = excluded.startTime, status = excluded.status, updatedAt = excluded.updatedAt
    `);
    const deactivateMarket = db.prepare(`UPDATE outcomes SET isActive = 0, updatedAt = ? WHERE gameId = ? AND marketId = ?`);
    const upOutcome = db.prepare(`
        INSERT INTO outcomes (id, gameId, marketId, marketName, marketGroup, specifier, outcomeId, outcomeName, odds, probability, isActive, updatedAt)
        VALUES (@id, @gameId, @marketId, @marketName, @marketGroup, @specifier, @outcomeId, @outcomeName, @odds, @probability, 1, @now)
        ON CONFLICT(id) DO UPDATE SET
            odds = excluded.odds, probability = excluded.probability, marketGroup = excluded.marketGroup, isActive = 1, updatedAt = excluded.updatedAt
    `);

    let outcomes = 0;
    const run = db.transaction((batch: Game[]) => {
        for (const g of batch) {
            upGame.run({ id: g.id, homeTeam: g.homeTeam, awayTeam: g.awayTeam, league: g.league, country: g.country, startTime: g.startTime, status: g.status, now });
            // Only the markets this feed carries are refreshed; a fuller per-event pass may have added others.
            for (const m of g.markets) {
                deactivateMarket.run(now, g.id, m.marketId);
            }
            for (const m of g.markets) {
                for (const o of m.outcomes) {
                    if (!o.odds || !o.probability) continue;
                    upOutcome.run({
                        id: outcomeKey(g.id, m.marketId, m.specifier, o.outcomeId), gameId: g.id,
                        marketId: m.marketId, marketName: m.marketName, marketGroup: m.group || 'Main', specifier: m.specifier,
                        outcomeId: o.outcomeId, outcomeName: o.name, odds: o.odds, probability: o.probability, now
                    });
                    outcomes++;
                }
            }
        }
    });
    run(games);
    return { games: games.length, outcomes };
};

/** Replaces a single game's full market catalogue (from the per-event endpoint). */
export const upsertEventMarkets = (gameId: string, markets: GameMarket[]): number => {
    const now = Date.now();
    const deactivate = db.prepare(`UPDATE outcomes SET isActive = 0, updatedAt = ? WHERE gameId = ?`);
    const upOutcome = db.prepare(`
        INSERT INTO outcomes (id, gameId, marketId, marketName, marketGroup, specifier, outcomeId, outcomeName, odds, probability, isActive, updatedAt)
        VALUES (@id, @gameId, @marketId, @marketName, @marketGroup, @specifier, @outcomeId, @outcomeName, @odds, @probability, 1, @now)
        ON CONFLICT(id) DO UPDATE SET
            odds = excluded.odds, probability = excluded.probability, marketGroup = excluded.marketGroup, isActive = 1, updatedAt = excluded.updatedAt
    `);
    const stamp = db.prepare(`UPDATE games SET marketsRefreshedAt = ?, marketCount = ? WHERE id = ?`);
    // An empty catalogue is never a reason to wipe what we already hold, but it still counts as
    // checked, otherwise the worker would re-fetch the same game forever.
    const incoming = markets.reduce((n, m) => n + m.outcomes.filter(o => o.odds && o.probability).length, 0);
    if (incoming === 0) {
        db.prepare(`UPDATE games SET marketsRefreshedAt = ? WHERE id = ?`).run(now, gameId);
        return 0;
    }
    let n = 0;
    db.transaction(() => {
        deactivate.run(now, gameId);
        for (const m of markets) {
            for (const o of m.outcomes) {
                if (!o.odds || !o.probability) continue;
                upOutcome.run({
                    id: outcomeKey(gameId, m.marketId, m.specifier, o.outcomeId), gameId,
                    marketId: m.marketId, marketName: m.marketName, marketGroup: m.group || 'Other', specifier: m.specifier,
                    outcomeId: o.outcomeId, outcomeName: o.name, odds: o.odds, probability: o.probability, now
                });
                n++;
            }
        }
        stamp.run(now, markets.length, gameId);
    })();
    return n;
};

/** Upcoming games whose full market catalogue is missing or older than `staleMs`, soonest first. */
export const getGamesNeedingMarkets = (withinMs: number, staleMs: number, limit: number): GameRow[] =>
    db.prepare(`
        SELECT id, homeTeam, awayTeam, league, country, startTime, status, updatedAt FROM games
        WHERE status = 0 AND startTime > ? AND startTime <= ? AND marketsRefreshedAt < ?
        ORDER BY startTime ASC LIMIT ?
    `).all(Date.now(), Date.now() + withinMs, Date.now() - staleMs, limit) as GameRow[];

/** Flags games that have kicked off but were not refreshed as started (status 1). */
export const markStartedGames = (): number =>
    db.prepare(`UPDATE games SET status = 1, updatedAt = ? WHERE status = 0 AND startTime <= ?`).run(Date.now(), Date.now()).changes;

export interface GameRow {
    id: string; homeTeam: string; awayTeam: string; league: string; country: string; startTime: number; status: number; updatedAt: number;
    marketsRefreshedAt?: number; marketCount?: number;
}

export const getGameById = (id: string): GameRow | null =>
    (db.prepare(`SELECT id, homeTeam, awayTeam, league, country, startTime, status, updatedAt, marketsRefreshedAt, marketCount FROM games WHERE id = ?`).get(id) as GameRow) || null;

export const getGames = (opts: { from: number; to: number; q?: string; limit?: number; majorOnly?: boolean; isMajor?: (country: string, league: string) => boolean }): GameRow[] => {
    const params: any[] = [opts.from, opts.to];
    let where = `startTime >= ? AND startTime < ?`;
    if (opts.q) {
        where += ` AND (homeTeam LIKE ? OR awayTeam LIKE ? OR league LIKE ? OR country LIKE ?)`;
        const like = `%${opts.q}%`;
        params.push(like, like, like, like);
    }
    params.push(opts.limit ?? 5000);
    const rows = db.prepare(`SELECT id, homeTeam, awayTeam, league, country, startTime, status, updatedAt, marketsRefreshedAt, marketCount FROM games WHERE ${where} ORDER BY startTime ASC LIMIT ?`)
             .all(...params) as GameRow[];
    return opts.majorOnly && opts.isMajor ? rows.filter(g => opts.isMajor!(g.country, g.league)) : rows;
};

export interface OutcomeRow {
    id: string; gameId: string; marketId: string; marketName: string; marketGroup: string; specifier: string | null;
    outcomeId: string; outcomeName: string; odds: number; probability: number; isActive: number;
}

/** All active outcomes for one game, grouped by market in a stable order. */
export const getGameMarkets = (gameId: string) => {
    const rows = db.prepare(`SELECT * FROM outcomes WHERE gameId = ? AND isActive = 1 ORDER BY marketGroup, CAST(marketId AS INTEGER), specifier, CAST(outcomeId AS INTEGER)`).all(gameId) as OutcomeRow[];
    const markets = new Map<string, { marketId: string; marketName: string; group: string; specifier: string | null; outcomes: { outcomeId: string; name: string; odds: number; probability: number }[] }>();
    for (const r of rows) {
        const key = `${r.marketId}|${r.specifier || ''}`;
        if (!markets.has(key)) markets.set(key, { marketId: r.marketId, marketName: r.marketName, group: r.marketGroup || 'Main', specifier: r.specifier, outcomes: [] });
        markets.get(key)!.outcomes.push({ outcomeId: r.outcomeId, name: r.outcomeName, odds: r.odds, probability: r.probability });
    }
    return [...markets.values()];
};

/** Active outcomes for a set of games, fetched in chunks to stay under SQLite's parameter limit. */
export const getOutcomesForGames = (gameIds: string[]): OutcomeRow[] => {
    const out: OutcomeRow[] = [];
    for (let i = 0; i < gameIds.length; i += 500) {
        const chunk = gameIds.slice(i, i + 500);
        const rows = db.prepare(`SELECT * FROM outcomes WHERE isActive = 1 AND marketId IN ('1','18','29','10') AND gameId IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as OutcomeRow[];
        out.push(...rows);
    }
    return out;
};

/** Groups that are entertainment rather than analysable bets; kept in the DB, left out of picks and slips. */
const EXCLUDED_GROUPS = new Set(['Players', 'Minutes']);

const prettyMarket = (name: string, specifier: string | null) => {
    if (!specifier) return name;
    const m = /^(total|hcp)=(.+)$/.exec(specifier);
    return m ? `${name} ${m[2]}` : `${name} (${specifier})`;
};

/** Candidate selections for the scout and slip builder, straight from the database. */
export const getCandidates = (opts: { from: number; to: number; minOdds: number; maxOdds: number; minProbability?: number; isMajor?: (country: string, league: string) => boolean }): CandidatePick[] => {
    const rows = db.prepare(`
        SELECT o.*, g.homeTeam, g.awayTeam, g.league, g.country, g.startTime
        FROM outcomes o JOIN games g ON g.id = o.gameId
        WHERE o.isActive = 1 AND g.status = 0 AND g.startTime > ? AND g.startTime >= ? AND g.startTime < ?
          AND o.odds >= ? AND o.odds <= ? AND o.probability >= ?
    `).all(Date.now(), opts.from, opts.to, opts.minOdds, opts.maxOdds, opts.minProbability ?? 0.0001) as any[];

    return rows
        .filter(r => !EXCLUDED_GROUPS.has(r.marketGroup))
        .filter(r => !opts.isMajor || opts.isMajor(r.country, r.league))
        .map(r => ({
            id: r.id, eventId: r.gameId, homeTeam: r.homeTeam, awayTeam: r.awayTeam,
            league: `${r.country} ${r.league}`, startTime: r.startTime,
            marketId: r.marketId, marketGroup: r.marketGroup || 'Main',
            marketName: prettyMarket(r.marketName, r.specifier),
            specifier: r.specifier, outcomeId: r.outcomeId, outcomeName: r.outcomeName,
            odds: r.odds, probability: r.probability, edge: r.probability - 1 / r.odds
        }));
};

// ---------------------------------------------------------------------------
// Slips
// ---------------------------------------------------------------------------

export interface SlipRecord {
    id: string;
    userId?: string;
    rangeKey: string;
    strategy: string;
    name: string;
    description: string;
    legs: any[];
    legCount: number;
    totalOdds: number;
    winProbability: number;
    riskLevel: string;
    targetOdds?: number;
    createdAt: number;
}

export const saveSlips = (slips: SlipRecord[]) => {
    const ins = db.prepare(`
        INSERT OR REPLACE INTO slips (id, userId, rangeKey, strategy, name, description, legsJson, legCount, totalOdds, winProbability, riskLevel, targetOdds, createdAt)
        VALUES (@id, @userId, @rangeKey, @strategy, @name, @description, @legsJson, @legCount, @totalOdds, @winProbability, @riskLevel, @targetOdds, @createdAt)
    `);
    db.transaction(() => {
        for (const s of slips) ins.run({ ...s, userId: s.userId ?? null, targetOdds: s.targetOdds ?? null, legsJson: JSON.stringify(s.legs) });
    })();
};

export const getSlipById = (id: string): (SlipRecord & { analysis?: string; analyzedAt?: number }) | null => {
    const r = db.prepare(`SELECT * FROM slips WHERE id = ?`).get(id) as any;
    return r ? { ...r, legs: JSON.parse(r.legsJson), legsJson: undefined } : null;
};

export const saveSlipAnalysis = (id: string, analysis: string) =>
    db.prepare(`UPDATE slips SET analysis = ?, analyzedAt = ? WHERE id = ?`).run(analysis, Date.now(), id);

export const getRecentSlips = (limit: number = 50): SlipRecord[] =>
    (db.prepare(`SELECT * FROM slips ORDER BY createdAt DESC LIMIT ?`).all(limit) as any[]).map(r => ({ ...r, legs: JSON.parse(r.legsJson), legsJson: undefined }));

export const pruneOldSlips = (days: number): number =>
    db.prepare(`DELETE FROM slips WHERE createdAt < ?`).run(Date.now() - days * 86400000).changes;

/** Removes games (and their outcomes) that finished more than `days` ago, keeping the DB small. */
export const pruneOldGames = (days: number): number =>
    db.prepare(`DELETE FROM games WHERE startTime < ?`).run(Date.now() - days * 86400000).changes;

/** Removes outcomes the bookmaker no longer offers (deactivated more than `hours` ago). Lines come and go, so these pile up. */
export const pruneInactiveOutcomes = (hours: number = 24): number =>
    db.prepare(`DELETE FROM outcomes WHERE isActive = 0 AND updatedAt < ?`).run(Date.now() - hours * 3600000).changes;

// ---------------------------------------------------------------------------
// Settings & scans
// ---------------------------------------------------------------------------

export const getAllSettingRows = (): Record<string, string> => {
    const rows = db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
};

export const setSettingRows = (entries: Record<string, string>) => {
    const up = db.prepare(`INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`);
    db.transaction(() => { for (const [k, v] of Object.entries(entries)) up.run(k, v, Date.now()); })();
};

export const saveScan = (scan: ScanRecord) => {
    db.prepare(`
        INSERT INTO scans (id, userId, rangeKey, settingsJson, overview, pickCount, candidates, model, durationMs, createdAt)
        VALUES (@id, @userId, @rangeKey, @settingsJson, @overview, @pickCount, @candidates, @model, @durationMs, @createdAt)
    `).run({ ...scan, userId: scan.userId ?? null, model: scan.model ?? null, durationMs: scan.durationMs ?? null });
};

export const getScans = (limit: number = 20): ScanRecord[] =>
    db.prepare(`SELECT * FROM scans ORDER BY createdAt DESC LIMIT ?`).all(limit) as ScanRecord[];

export const getPicksForScan = (scanId: string): PickEntry[] =>
    db.prepare(`SELECT * FROM picks WHERE scanId = ? ORDER BY probability DESC`).all(scanId) as PickEntry[];

// ---------------------------------------------------------------------------
// Stats & lifecycle
// ---------------------------------------------------------------------------

let statsCache: { at: number; value: any } | null = null;
export const getSystemStats = (maxAgeMs: number = 60000) => {
    if (statsCache && Date.now() - statsCache.at < maxAgeMs) return statsCache.value;
    const count = (sql: string) => (db.prepare(sql).get() as any).c as number;
    const now = Date.now();
    const value = {
        totalUsers: count(`SELECT COUNT(*) c FROM users`),
        verifiedUsers: count(`SELECT COUNT(*) c FROM users WHERE isVerified = 1`),
        totalAnalyses: count(`SELECT COUNT(*) c FROM analyses`),
        totalPicks: count(`SELECT COUNT(*) c FROM picks`),
        livePicks: count(`SELECT COUNT(*) c FROM picks WHERE status = 0 AND startTime > ${now}`),
        scanPicks: count(`SELECT COUNT(*) c FROM picks WHERE source = 'scan'`),
        totalScans: count(`SELECT COUNT(*) c FROM scans`),
        gamesStored: count(`SELECT COUNT(*) c FROM games`),
        gamesUpcoming: count(`SELECT COUNT(*) c FROM games WHERE status = 0 AND startTime > ${now}`),
        outcomesStored: count(`SELECT COUNT(*) c FROM outcomes WHERE isActive = 1`),
        marketsTracked: count(`SELECT COUNT(*) c FROM (SELECT DISTINCT marketId FROM outcomes)`),
        gamesWithFullMarkets: count(`SELECT COUNT(*) c FROM games WHERE status = 0 AND startTime > ${now} AND marketsRefreshedAt > 0`),
        slipsStored: count(`SELECT COUNT(*) c FROM slips`),
        dbSizeBytes: (db.prepare(`SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()`).get() as any).size as number,
        dbPath: DB_PATH,
        journalMode: db.pragma('journal_mode', { simple: true }),
        walBytes: walSize()
    };
    statsCache = { at: Date.now(), value };
    return value;
};
export const invalidateStats = () => { statsCache = null; };

const walSize = (): number => { try { return require('fs').statSync(DB_PATH + '-wal').size; } catch { return 0; } };

/**
 * Folds the write-ahead log into the main file and truncates it. TRUNCATE needs a moment with no
 * active readers; if one is busy we fall back to PASSIVE and try again next time. Returns a summary.
 */
export const checkpoint = (mode: 'PASSIVE' | 'TRUNCATE' = 'TRUNCATE'): { busy: number; log: number; checkpointed: number; walBytes: number } => {
    try {
        const r = (db.pragma(`wal_checkpoint(${mode})`) as any[])[0] || {};
        return { busy: r.busy ?? -1, log: r.log ?? -1, checkpointed: r.checkpointed ?? -1, walBytes: walSize() };
    } catch (e) {
        if (mode === 'TRUNCATE') return checkpoint('PASSIVE');
        return { busy: -1, log: -1, checkpointed: -1, walBytes: walSize() };
    }
};

export const closeDb = () => { try { db.close(); } catch { /* already closed */ } };
