import 'dotenv/config';
import Fastify, { FastifyRequest, FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import path from 'path';
import fastifyStatic from '@fastify/static';

import { fetchShareCode, shareSelections } from './services/sportyBet';
import { analyzeRisk } from './analysts/riskAnalyst';
import { scoutGames, ScoutResult, ScoutSettings } from './analysts/dailyScout';
import { buildSlips, BuiltSlip } from './analysts/slipBuilder';
import { buildTargetSlips } from './analysts/targetBuilder';
import { analyzeSlip } from './analysts/slipAnalyst';
import { isMajorLeague, majorOnlyDefault } from './services/leagues';
import { runSlipJobs } from './services/slipRunner';
import {
    getUserAnalysisHistory, saveAnalysisRecord, saveTopPicks, getGlobalTopPicks, getUserTopPicks,
    getAllUsers, getSystemStats, updateUserSettings, getUserById, getAnalysisRecord, getUserByEmail,
    saveUser, updateVerificationStatus, updateVerificationCode, recordLoginFailure, recordLoginSuccess,
    setUserFlags, getGames, getOutcomesForGames, getCandidates, saveScan, getScans, getPicksForScan,
    getGameById, getGameMarkets, saveSlips, getSlipById, getRecentSlips, saveSlipAnalysis, saveRecommendedSlip, RecommendedSlip, closeDb, checkpoint, PickEntry
} from './services/db';
import { settings, applyAiOverridesToEnv, snapshotEnvDefaults } from './services/settings';
import { refreshFixtures, getRefreshStatus, startBackgroundJobs, rescheduleFixtures, stopBackgroundJobs, enrichSingleGame, requestMarkets, dataEvents, updateAllData } from './services/fixtures';
import {
    hashPassword, comparePassword, generateToken, verifyToken, tokenFromHeader, generateVerificationCode,
    generateId, normalizeEmail, isValidEmail, validatePassword, cleanName, TokenPayload
} from './services/auth';
import { sendVerificationEmail } from './services/email';

snapshotEnvDefaults();
applyAiOverridesToEnv();

const fastify = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, bodyLimit: 1024 * 1024 });

fastify.register(cors, { origin: process.env.CORS_ORIGIN || '*' });
fastify.register(fastifyStatic, { root: path.join(__dirname, '../public'), prefix: '/' });

// Every unhandled error becomes a clean JSON response instead of a crash or an HTML page.
fastify.setErrorHandler((error: any, request, reply) => {
    const status = error.validation ? 400 : (error.statusCode || 500);
    if (status >= 500) fastify.log.error(error);
    reply.status(status).send({ error: error.validation ? `Invalid request: ${error.message}` : (status >= 500 ? 'Internal Server Error' : error.message) });
});

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

type AuthedRequest = FastifyRequest & { user?: TokenPayload };

const userFromRequest = (request: FastifyRequest): TokenPayload | undefined => {
    const token = tokenFromHeader(request.headers.authorization);
    return token ? verifyToken(token) || undefined : undefined;
};

/** Attaches the user when a valid token is present; rejects only invalid tokens. */
const authenticate = async (request: AuthedRequest, reply: FastifyReply) => {
    const token = tokenFromHeader(request.headers.authorization);
    if (!token) return;
    const decoded = verifyToken(token);
    if (!decoded) return reply.status(401).send({ error: 'Unauthorized' });
    request.user = decoded;
};

const requireAuth = async (request: AuthedRequest, reply: FastifyReply) => {
    await authenticate(request, reply);
    if (reply.sent) return;
    if (!request.user) return reply.status(401).send({ error: 'Login required' });
};

const authorizeAdmin = async (request: AuthedRequest, reply: FastifyReply) => {
    await requireAuth(request, reply);
    if (reply.sent) return;
    // Re-check against the database so a demoted admin loses access immediately.
    const user = getUserById(request.user!.userId);
    if (!user || !user.isAdmin) return reply.status(403).send({ error: 'Admin access required' });
};

const userSettingsPayload = (user: ReturnType<typeof getUserById>) => user ? {
    minOdds: user.prefMinOdds, maxRisk: user.prefMaxRisk, marketFocus: user.prefMarketFocus, minConfidence: user.prefMinConfidence
} : null;

const sessionPayload = (user: NonNullable<ReturnType<typeof getUserById>>) => ({
    token: generateToken(user.id, user.email, !!user.isAdmin, settings.get<number>('auth.tokenDays')),
    email: user.email,
    isAdmin: !!user.isAdmin,
    firstName: user.firstName,
    settings: userSettingsPayload(user)
});

const issueVerificationCode = async (userId: string, email: string) => {
    const code = generateVerificationCode();
    updateVerificationCode(userId, code, Date.now() + settings.get<number>('auth.codeExpiryMinutes') * 60000);
    await sendVerificationEmail(email, code);
};

// ---------------------------------------------------------------------------
// Auth routes
// ---------------------------------------------------------------------------

const authBodySchema = (required: string[]) => ({
    body: { type: 'object', required, properties: {
        email: { type: 'string', maxLength: 254 }, password: { type: 'string', maxLength: 256 }, code: { type: 'string', maxLength: 12 },
        firstName: { type: 'string', maxLength: 100 }, lastName: { type: 'string', maxLength: 100 }, gender: { type: 'string', maxLength: 20 }
    } }
});

fastify.post<{ Body: { email: string, password: string, firstName: string, lastName: string, gender: string } }>(
    '/api/auth/register', { schema: authBodySchema(['email', 'password']) }, async (request, reply) => {
    if (!settings.get<boolean>('auth.allowRegistration')) {
        return reply.status(403).send({ error: 'Registration is currently closed.' });
    }
    const email = normalizeEmail(request.body.email);
    if (!isValidEmail(email)) return reply.status(400).send({ error: 'Please enter a valid email address.' });
    const passwordError = validatePassword(request.body.password, settings.get<number>('auth.minPasswordLength'));
    if (passwordError) return reply.status(400).send({ error: passwordError });

    const firstName = cleanName(request.body.firstName);
    const lastName = cleanName(request.body.lastName);
    if (!firstName) return reply.status(400).send({ error: 'First name is required.' });

    const existing = getUserByEmail(email);
    if (existing) {
        if (existing.isVerified) return reply.status(400).send({ error: 'An account with this email already exists. Please log in.', code: 'ALREADY_VERIFIED' });
        return reply.status(400).send({ error: 'This account exists but is not verified yet. Please verify your email.', code: 'NEEDS_VERIFICATION', email });
    }

    const requireVerification = settings.get<boolean>('auth.requireEmailVerification');
    const id = generateId();
    saveUser({
        id, email, passwordHash: await hashPassword(request.body.password),
        isVerified: requireVerification ? 0 : 1, isAdmin: 0,
        firstName, lastName, gender: cleanName(request.body.gender) || undefined,
        prefMinOdds: settings.get<number>('picks.defaultMinOdds'), prefMinConfidence: settings.get<number>('picks.defaultMinConfidence')
    });

    if (!requireVerification) {
        const user = getUserById(id)!;
        recordLoginSuccess(id);
        return { message: 'Account created.', verified: true, ...sessionPayload(user) };
    }

    try {
        await issueVerificationCode(id, email);
    } catch (e: any) {
        fastify.log.error(e);
        return reply.status(502).send({ error: 'Account created but the verification email could not be sent. Use "Resend" in a moment.', code: 'NEEDS_VERIFICATION', email });
    }
    return { message: 'Registration successful. Please check your email for a verification code.', verified: false, userId: id, email };
});

fastify.post<{ Body: { email: string } }>('/api/auth/resend-code', { schema: authBodySchema(['email']) }, async (request, reply) => {
    const email = normalizeEmail(request.body.email);
    const user = getUserByEmail(email);
    if (!user) return reply.status(404).send({ error: 'No account found for that email.' });
    if (user.isVerified) return reply.status(400).send({ error: 'This account is already verified. Please log in.' });

    const cooldown = settings.get<number>('auth.resendCooldownMinutes') * 60000;
    const nextAllowed = (user.lastCodeSentAt || 0) + cooldown;
    if (Date.now() < nextAllowed) {
        const waitSeconds = Math.ceil((nextAllowed - Date.now()) / 1000);
        return reply.status(429).send({ error: `Please wait ${waitSeconds} seconds before requesting a new code.`, waitSeconds });
    }
    await issueVerificationCode(user.id, user.email);
    return { message: 'A new verification code has been sent.' };
});

fastify.post<{ Body: { email: string, code: string } }>('/api/auth/verify', { schema: authBodySchema(['email', 'code']) }, async (request, reply) => {
    const email = normalizeEmail(request.body.email);
    const code = String(request.body.code).trim();
    const user = getUserByEmail(email);
    if (!user || !user.verificationCode || user.verificationCode !== code) {
        return reply.status(400).send({ error: 'Invalid verification code.' });
    }
    if (user.verificationExpiresAt && Date.now() > user.verificationExpiresAt) {
        return reply.status(400).send({ error: 'That code has expired. Please request a new one.', code: 'EXPIRED' });
    }
    updateVerificationStatus(user.id, true);
    recordLoginSuccess(user.id);
    return { message: 'Email verified successfully.', ...sessionPayload(getUserById(user.id)!) };
});

fastify.post<{ Body: { email: string, password: string } }>('/api/auth/login', { schema: authBodySchema(['email', 'password']) }, async (request, reply) => {
    const email = normalizeEmail(request.body.email);
    const user = getUserByEmail(email);
    // Same response for unknown email and wrong password, so emails cannot be enumerated.
    if (!user) return reply.status(401).send({ error: 'Invalid email or password.' });

    if (user.lockedUntil && Date.now() < user.lockedUntil) {
        const minutes = Math.ceil((user.lockedUntil - Date.now()) / 60000);
        return reply.status(423).send({ error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, lockedUntil: user.lockedUntil });
    }

    if (!(await comparePassword(request.body.password, user.passwordHash))) {
        const { locked, lockedUntil } = recordLoginFailure(user.id, settings.get<number>('auth.maxFailedLogins'), settings.get<number>('auth.lockoutMinutes') * 60000);
        if (locked) return reply.status(423).send({ error: 'Too many failed attempts. Your account is temporarily locked.', lockedUntil });
        return reply.status(401).send({ error: 'Invalid email or password.' });
    }

    if (!user.isVerified && settings.get<boolean>('auth.requireEmailVerification')) {
        return reply.status(403).send({ error: 'Please verify your email first.', needsVerification: true, email });
    }
    if (!user.isVerified) updateVerificationStatus(user.id, true); // verification was switched off since they registered

    recordLoginSuccess(user.id);
    return sessionPayload(getUserById(user.id)!);
});

/** Restores a session from a stored token and returns fresh profile + settings. */
fastify.get('/api/auth/me', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = getUserById((request as AuthedRequest).user!.userId);
    if (!user) return reply.status(401).send({ error: 'Account no longer exists' });
    return { email: user.email, isAdmin: !!user.isAdmin, firstName: user.firstName, lastName: user.lastName, settings: userSettingsPayload(user), lastLoginAt: user.lastLoginAt };
});

// ---------------------------------------------------------------------------
// User routes
// ---------------------------------------------------------------------------

const parseDate = (value?: string) => { const t = value ? new Date(value).getTime() : NaN; return Number.isFinite(t) ? t : undefined; };

fastify.get<{ Querystring: { startDate?: string, endDate?: string } }>('/api/user/history', { preHandler: [requireAuth] }, async (request) => {
    const user = (request as AuthedRequest).user!;
    const profile = getUserById(user.userId);
    return {
        history: getUserAnalysisHistory(user.userId),
        topPicks: getUserTopPicks(user.userId, settings.get<number>('picks.topLimit'), parseDate(request.query.startDate), parseDate(request.query.endDate)),
        settings: profile ? { marketFocus: profile.prefMarketFocus, minConfidence: profile.prefMinConfidence } : null
    };
});

fastify.post<{ Body: { minOdds: number, maxRisk: string, marketFocus: string, minConfidence: number } }>('/api/user/settings', { preHandler: [requireAuth] }, async (request, reply) => {
    const b = request.body || ({} as any);
    const minOdds = Number(b.minOdds), minConfidence = Number(b.minConfidence);
    if (!(minOdds >= 1.01 && minOdds <= 50) || !(minConfidence >= 0.1 && minConfidence <= 0.99)) {
        return reply.status(400).send({ error: 'Settings out of range.' });
    }
    if (!['low', 'medium', 'high'].includes(b.maxRisk) || !['all', 'goals', 'halves'].includes(b.marketFocus)) {
        return reply.status(400).send({ error: 'Invalid setting value.' });
    }
    updateUserSettings((request as AuthedRequest).user!.userId, { prefMinOdds: minOdds, prefMaxRisk: b.maxRisk, prefMarketFocus: b.marketFocus, prefMinConfidence: minConfidence });
    return { message: 'Settings saved' };
});

// ---------------------------------------------------------------------------
// Picks, booking, analysis
// ---------------------------------------------------------------------------

fastify.get<{ Querystring: { startDate?: string, endDate?: string } }>('/api/top-picks', async (request) => {
    let minConfidence = settings.get<number>('picks.defaultMinConfidence');
    const decoded = userFromRequest(request);
    if (decoded) {
        const user = getUserById(decoded.userId);
        if (user?.prefMinConfidence) minConfidence = user.prefMinConfidence;
    }
    return getGlobalTopPicks(settings.get<number>('picks.topLimit'), minConfidence, parseDate(request.query.startDate), parseDate(request.query.endDate));
});

fastify.post<{ Body: { selections: { eventId: string, marketId: string, outcomeId: string, specifier?: string | null }[] } }>('/api/book', async (request, reply) => {
    const selections = request.body?.selections;
    if (!Array.isArray(selections) || selections.length === 0) return reply.status(400).send({ error: 'No selections provided' });
    const max = settings.get<number>('book.maxSelections');
    if (selections.length > max) return reply.status(400).send({ error: `A slip can hold at most ${max} selections. You sent ${selections.length}.`, maxSelections: max });
    const result = await shareSelections(selections as any);
    if (result) return result;
    return reply.status(502).send({ error: 'SportyBet could not generate a share code for these selections.' });
});

/** Books the recommended legs on SportyBet and returns the slip with its share code. */
const bookRecommended = async (rec: RecommendedSlip): Promise<RecommendedSlip> => {
    if (rec.legs.length === 0) return { ...rec, shareCode: null, shareURL: null, droppedCount: 0, bookingError: 'No selections were recommended.' };
    try {
        const result = await shareSelections(rec.legs.map(l => ({ eventId: l.id, marketId: l.marketId, outcomeId: l.outcomeId, specifier: l.specifier || null })));
        if (result) return { ...rec, shareCode: result.shareCode, shareURL: result.shareURL, droppedCount: result.droppedCount, bookingError: null, updatedAt: Date.now() };
        return { ...rec, shareCode: null, shareURL: null, bookingError: 'SportyBet could not create a share code (markets may have closed).' };
    } catch (e: any) {
        return { ...rec, shareCode: null, shareURL: null, bookingError: e.message };
    }
};

const buildRecommended = (matches: any[], analysis: { recommendations: { n: number; keep: boolean; risk: string; reason: string }[]; slipVerdict: string; aiUsed: boolean; model: string }): RecommendedSlip => {
    const byN = new Map(analysis.recommendations.map(r => [r.n, r]));
    const legs: any[] = [], skipped: any[] = [];
    matches.forEach((m, i) => {
        const r = byN.get(i + 1);
        const entry = { ...m, risk: r?.risk || 'Medium', reason: r?.reason || '' };
        (r?.keep ? legs : skipped).push(entry);
    });
    return {
        legs, skipped,
        totalOdds: Math.round(legs.reduce((o, l) => o * l.odds, 1) * 100) / 100,
        winProbability: legs.reduce((p, l) => p * l.probability, 1),
        slipVerdict: analysis.slipVerdict, aiUsed: analysis.aiUsed, model: analysis.model
    };
};

fastify.get<{ Params: { shareCode: string } }>('/analyze/:shareCode', async (request, reply) => {
    const shareCode = String(request.params.shareCode).trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(shareCode)) return reply.status(400).send({ error: 'That does not look like a share code.' });
    const userId = userFromRequest(request)?.userId;
    fastify.log.info(`Analysis for ${shareCode} by user ${userId || 'anonymous'}`);

    const existing = getAnalysisRecord(shareCode);
    if (existing) {
        if (userId && !existing.userId) saveAnalysisRecord(shareCode, existing.matches, existing.riskReport, userId);
        let recommended = existing.recommended;
        if (!recommended) {
            // Analysis from before recommendations existed: judge by probability, no AI call.
            recommended = await bookRecommended(buildRecommended(existing.matches, {
                recommendations: existing.matches.map((m: any, i: number) => ({ n: i + 1, keep: m.probability >= 0.72, risk: m.probability >= 0.72 ? 'Low' : 'Medium', reason: `Bookmaker probability ${(m.probability * 100).toFixed(0)}%.` })),
                slipVerdict: 'Ranked by probability only.', aiUsed: false, model: 'fallback'
            }));
            saveRecommendedSlip(shareCode, recommended);
        }
        return { ...existing, matchCount: existing.matches.length, recommended, cached: true };
    }

    const matches = await fetchShareCode(shareCode);
    if (matches.length === 0) return reply.status(404).send({ error: 'No valid games found for that share code.' });

    applyAiOverridesToEnv();
    const analysis = await analyzeRisk(matches);
    const recommended = await bookRecommended(buildRecommended(matches, analysis));

    const threshold = settings.get<number>('picks.sharePickThreshold');
    const topPicks = recommended.legs.filter(m => m.probability >= threshold).map(m => ({ ...m, eventId: m.id, source: 'share', userId, riskLevel: m.risk, reason: m.reason }));
    if (topPicks.length > 0) saveTopPicks(topPicks, userId);
    saveAnalysisRecord(shareCode, matches, analysis.report, userId);
    saveRecommendedSlip(shareCode, recommended);

    return { shareCode, matchCount: matches.length, matches, riskReport: analysis.report, recommended, cached: false };
});

/** Re-creates the SportyBet share code for an analysis's recommended legs (odds move, codes expire). */
fastify.post<{ Params: { shareCode: string } }>('/analyze/:shareCode/rebook', async (request, reply) => {
    const shareCode = String(request.params.shareCode).trim().toUpperCase();
    const existing = getAnalysisRecord(shareCode);
    if (!existing?.recommended) return reply.status(404).send({ error: 'No recommended slip for that code yet. Analyze it first.' });
    const recommended = await bookRecommended(existing.recommended);
    saveRecommendedSlip(shareCode, recommended);
    return { shareCode, recommended };
});

// ---------------------------------------------------------------------------
// Games (served from the database, refreshed in the background)
// ---------------------------------------------------------------------------

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const DAY = 86400000;

/** Resolves a range key or explicit dates into [from, to), capped at the configured horizon. */
const resolveRange = (q: { range?: string; from?: string; to?: string }) => {
    const now = Date.now();
    const horizonEnd = now + settings.get<number>('fixtures.horizonDays') * DAY;
    const today = startOfDay(now);
    let from = today, to = today + DAY, key = 'today';
    switch ((q.range || '').toLowerCase()) {
        case 'tomorrow': from = today + DAY; to = today + 2 * DAY; key = 'tomorrow'; break;
        case 'week': case '7d': to = today + 7 * DAY; key = 'week'; break;
        case '2weeks': case '14d': to = today + 14 * DAY; key = '2weeks'; break;
        case 'month': case '30d': to = today + 30 * DAY; key = 'month'; break;
        case 'all': to = horizonEnd + DAY; key = 'all'; break;
        case 'custom': {
            const f = parseDate(q.from), t = parseDate(q.to);
            if (f) from = startOfDay(f);
            to = t ? startOfDay(t) + DAY : from + DAY;
            key = `custom:${new Date(from).toISOString().slice(0, 10)}:${new Date(to - 1).toISOString().slice(0, 10)}`;
            break;
        }
        case 'today': default: break;
    }
    return { from, to: Math.min(to, horizonEnd + DAY), key };
};

const mainOdds = (outcomes: { marketId: string; specifier: string | null; outcomeName: string; odds: number }[]) => {
    const find = (marketId: string, specifier: string | null, name: string) =>
        outcomes.find(o => o.marketId === marketId && (o.specifier || null) === specifier && o.outcomeName === name)?.odds ?? null;
    return {
        home: find('1', null, 'Home'), draw: find('1', null, 'Draw'), away: find('1', null, 'Away'),
        over25: find('18', 'total=2.5', 'Over 2.5'), under25: find('18', 'total=2.5', 'Under 2.5'), gg: find('29', null, 'Yes')
    };
};

fastify.get<{ Querystring: { range?: string; from?: string; to?: string; q?: string; markets?: string; major?: string } }>('/api/games', async (request) => {
    const { from, to, key } = resolveRange(request.query);
    const majorOnly = request.query.major === undefined ? majorOnlyDefault() : request.query.major === '1';
    const games = getGames({ from, to, q: request.query.q?.trim().slice(0, 60), majorOnly, isMajor: isMajorLeague });
    const outcomes = getOutcomesForGames(games.map(g => g.id));
    const byGame = new Map<string, typeof outcomes>();
    for (const o of outcomes) { if (!byGame.has(o.gameId)) byGame.set(o.gameId, []); byGame.get(o.gameId)!.push(o); }

    const includeMarkets = request.query.markets === '1';
    const days = new Map<string, any>();
    for (const g of games) {
        const dayKey = new Date(g.startTime).toISOString().slice(0, 10);
        if (!days.has(dayKey)) days.set(dayKey, { date: dayKey, leagues: new Map<string, any>() });
        const leagues = days.get(dayKey).leagues as Map<string, any>;
        const lk = `${g.country} · ${g.league}`;
        if (!leagues.has(lk)) leagues.set(lk, { name: g.league, country: g.country, games: [] });
        const outs = byGame.get(g.id) || [];
        leagues.get(lk).games.push({
            id: g.id, homeTeam: g.homeTeam, awayTeam: g.awayTeam, startTime: g.startTime, status: g.status,
            odds: mainOdds(outs),
            ...(includeMarkets ? { markets: outs.map(o => ({ marketId: o.marketId, marketName: o.marketName, specifier: o.specifier, outcomeId: o.outcomeId, outcomeName: o.outcomeName, odds: o.odds, probability: o.probability })) } : {})
        });
    }
    return {
        range: key, from, to, count: games.length, majorOnly,
        refresh: getRefreshStatus(),
        days: [...days.values()].map(d => ({ date: d.date, leagues: [...d.leagues.values()] }))
    };
});

// Back-compat alias
fastify.get<{ Querystring: { refresh?: string } }>('/api/games/today', async (request, reply) => reply.redirect('/api/games?range=today'));

// Scans call the AI, so identical requests share one result for a while.
const scanCache = new Map<string, { at: number; result: ScoutResult & { scanId: string } }>();

const scoutSettingsFor = (userId?: string): ScoutSettings => {
    const user = userId ? getUserById(userId) : null;
    return {
        minOdds: user?.prefMinOdds ?? settings.get<number>('picks.defaultMinOdds'),
        maxOdds: settings.get<number>('scout.maxOdds'),
        minConfidence: user?.prefMinConfidence ?? settings.get<number>('picks.defaultMinConfidence'),
        maxRisk: ((user?.prefMaxRisk as any) || 'medium'),
        maxPicks: settings.get<number>('scout.maxPicks'),
        shortlistSize: settings.get<number>('scout.shortlistSize'),
        quotas: { banker: settings.get<number>('scout.bankerQuota'), value: settings.get<number>('scout.valueQuota'), booster: settings.get<number>('scout.boosterQuota') },
        excludeKeywords: settings.get<string>('scout.excludeKeywords').split(',').map(s => s.trim()).filter(Boolean)
    };
};

fastify.post<{ Body: { range?: string; from?: string; to?: string; force?: boolean } }>('/api/games/scan', async (request, reply) => {
    const body = request.body || {};
    const userId = userFromRequest(request)?.userId;
    const { from, to, key } = resolveRange(body);
    const scout = scoutSettingsFor(userId);
    const cacheKey = JSON.stringify({ key, scout });
    const ttl = settings.get<number>('scout.cacheMinutes') * 60000;

    const cached = scanCache.get(cacheKey);
    if (!body.force && cached && Date.now() - cached.at < ttl) {
        return { ...cached.result, cached: true, scannedAt: cached.at, range: key };
    }

    const started = Date.now();
    const candidates = getCandidates({ from, to, minOdds: scout.minOdds, maxOdds: scout.maxOdds, isMajor: majorOnlyDefault() ? isMajorLeague : undefined });
    if (candidates.length === 0) {
        return reply.status(404).send({ error: 'No upcoming games stored for that period yet. Fixtures refresh in the background; try again shortly or ask an admin to refresh.' });
    }
    fastify.log.info(`Scouting ${candidates.length} candidate outcomes (${key}) for ${userId || 'anonymous'}`);

    applyAiOverridesToEnv();
    const result = await scoutGames(candidates, scout);
    const scanId = generateId();
    result.picks.forEach(p => { p.scanId = scanId; });
    if (result.picks.length > 0) saveTopPicks(result.picks, userId);
    saveScan({ id: scanId, userId, rangeKey: key, settingsJson: JSON.stringify(scout), overview: result.overview, pickCount: result.picks.length, candidates: result.candidatesConsidered, model: result.model, durationMs: Date.now() - started, createdAt: started });

    const full = { ...result, scanId };
    scanCache.set(cacheKey, { at: Date.now(), result: full });
    return { ...full, cached: false, scannedAt: Date.now(), range: key, candidatesTotal: candidates.length };
});

fastify.post('/api/games/today/scan', async (request, reply) => reply.redirect('/api/games/scan', 307));

fastify.get('/api/games/status', async () => ({ refresh: getRefreshStatus(), horizonDays: settings.get<number>('fixtures.horizonDays') }));
fastify.get('/api/config', async () => ({ maxSelections: settings.get<number>('book.maxSelections'), horizonDays: settings.get<number>('fixtures.horizonDays'), majorOnly: majorOnlyDefault(), targets: settings.get<string>('targets.list').split(',').map(Number).filter(n => n > 1) }));

// The "Update Data" button. Starts a one-shot update and returns at once; the page polls /api/games/status.
fastify.post('/api/games/update', async () => {
    const current = getRefreshStatus();
    if (current.updating) return { message: 'An update is already running.', refresh: current };
    updateAllData('button').catch(() => { /* logged inside */ });
    return { message: 'Update started.', refresh: getRefreshStatus() };
});

// Full market catalogue for one game. Fetches live from SportyBet when the stored copy is missing or stale.
fastify.get<{ Params: { id: string }, Querystring: { refresh?: string; wait?: string } }>('/api/games/:id/markets', async (request, reply) => {
    const game = getGameById(request.params.id);
    if (!game) return reply.status(404).send({ error: 'Game not found' });
    const stale = settings.get<number>('fixtures.fullMarketsStaleMinutes') * 60000;
    const upcoming = game.status === 0 && game.startTime > Date.now();
    const isStale = !game.marketsRefreshedAt || (settings.get<boolean>('fixtures.autoRefresh') && Date.now() - game.marketsRefreshedAt > stale);
    let fetched = false, pending = false;
    if (upcoming && (request.query.refresh === '1' || isStale)) {
        if (request.query.wait === '1') {
            // Explicit opt-in to wait for a live fetch.
            try { await enrichSingleGame(game.id); fetched = true; }
            catch (e: any) { fastify.log.warn(`Live market fetch failed for ${game.id}: ${e.message}`); }
        } else {
            // Default: answer from the database now, let the background worker fill the catalogue.
            pending = requestMarkets(game.id);
        }
    }
    const markets = getGameMarkets(game.id);
    const groups = new Map<string, any[]>();
    for (const m of markets) { if (!groups.has(m.group)) groups.set(m.group, []); groups.get(m.group)!.push(m); }
    const order = ['Main', 'Goals', 'Half', 'Combo', 'Corners', 'Bookings', 'Match', 'Teams', 'Minutes', 'Players', 'Other'];
    return {
        game: { ...getGameById(game.id) }, fetched, pending,
        marketCount: markets.length,
        groups: [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([name, list]) => ({ name, markets: list }))
    };
});

// ---------------------------------------------------------------------------
// Slips
// ---------------------------------------------------------------------------

const slipCache = new Map<string, { at: number; slips: BuiltSlip[] }>();

const currentAiPicks = (from: number, to: number): PickEntry[] =>
    getGlobalTopPicks(500, 0, from, to).filter(p => p.source === 'scan');

fastify.get<{ Querystring: { range?: string; from?: string; to?: string; target?: string; count?: string; refresh?: string; sort?: string } }>('/api/slips', async (request, reply) => {
    const { from, to, key } = resolveRange(request.query);
    const userId = userFromRequest(request)?.userId;
    const user = userId ? getUserById(userId) : null;
    const target = request.query.target ? Number(request.query.target) : undefined;
    const count = Math.max(15, Math.min(60, parseInt(request.query.count || '') || settings.get<number>('slips.count')));
    const slipSettings = {
        count, maxLegs: settings.get<number>('slips.maxLegs'),
        minLegProbability: settings.get<number>('slips.minLegProbability'),
        maxOverlap: settings.get<number>('slips.maxOverlap'),
        targetOdds: target && Number.isFinite(target) ? Math.min(5000, Math.max(1.2, target)) : undefined
    };
    const minOdds = user?.prefMinOdds ?? settings.get<number>('picks.defaultMinOdds');
    const cacheKey = JSON.stringify({ key, slipSettings, minOdds });
    const ttl = settings.get<number>('slips.cacheMinutes') * 60000;
    const cached = slipCache.get(cacheKey);
    if (request.query.refresh !== '1' && cached && Date.now() - cached.at < ttl) {
        return { range: key, from, to, count: cached.slips.length, cached: true, generatedAt: cached.at, slips: sortSlips(cached.slips, request.query.sort) };
    }

    let result: { slips: BuiltSlip[]; poolSize: number; aiPicks: number };
    try {
        const [r] = await runSlipJobs([{ key, from, to, slipSettings, minOdds, userId }]);
        result = r;
    } catch (e: any) {
        // Worker unavailable: build inline rather than fail the request.
        fastify.log.warn(`Slip worker failed (${e.message}); building inline`);
        const candidates = getCandidates({ from, to, minOdds, maxOdds: 15, minProbability: Math.max(0.1, slipSettings.minLegProbability - 0.25), isMajor: majorOnlyDefault() ? isMajorLeague : undefined });
        const aiPicks = currentAiPicks(from, to);
        result = { slips: candidates.length ? buildSlips(candidates, aiPicks, slipSettings, key, userId) : [], poolSize: candidates.length, aiPicks: aiPicks.length };
    }
    if (result.poolSize === 0) {
        return reply.status(404).send({ error: 'No upcoming games stored for that period yet. Fixtures refresh in the background; try again shortly.' });
    }
    if (result.slips.length > 0) saveSlips(result.slips);
    slipCache.set(cacheKey, { at: Date.now(), slips: result.slips });
    return { range: key, from, to, count: result.slips.length, cached: false, generatedAt: Date.now(), poolSize: result.poolSize, aiPicks: result.aiPicks, slips: sortSlips(result.slips, request.query.sort) };
});

/** Pre-builds slips for the standard periods so the Slips page is served from memory. */
const STANDARD_RANGES = ['today', 'tomorrow', 'week', '2weeks', 'month'];
let pregenTimer: NodeJS.Timeout | null = null;
let lastPregenAt = 0;
const PREGEN_MIN_GAP_MS = 2 * 60 * 1000;
/** Throttled, not debounced: data events arrive every few seconds while the market worker runs. */
const pregenerateSlips = () => {
    if (pregenTimer) return; // already scheduled
    const wait = Math.max(5000, lastPregenAt + PREGEN_MIN_GAP_MS - Date.now());
    pregenTimer = setTimeout(async () => {
        pregenTimer = null;
        lastPregenAt = Date.now();
        const started = Date.now();
        const slipSettings = {
            count: settings.get<number>('slips.count'), maxLegs: settings.get<number>('slips.maxLegs'),
            minLegProbability: settings.get<number>('slips.minLegProbability'), maxOverlap: settings.get<number>('slips.maxOverlap'), targetOdds: undefined as number | undefined
        };
        const minOdds = settings.get<number>('picks.defaultMinOdds');
        const jobs = STANDARD_RANGES.map(range => { const { from, to, key } = resolveRange({ range }); return { key, from, to, slipSettings, minOdds }; });
        try {
            const results = await runSlipJobs(jobs, 120000);
            let built = 0;
            for (const r of results) {
                if (r.slips.length) { saveSlips(r.slips); built += r.slips.length; }
                slipCache.set(JSON.stringify({ key: r.key, slipSettings, minOdds }), { at: Date.now(), slips: r.slips });
            }
            fastify.log.info(`🧾 Pre-built ${built} slips for ${STANDARD_RANGES.length} periods in a worker thread (${Date.now() - started} ms)`);
        } catch (e: any) {
            fastify.log.warn(`Slip pre-generation failed: ${e.message}`);
        }
    }, wait);
    pregenTimer.unref?.();
};
dataEvents.on('refreshed', pregenerateSlips);
dataEvents.on('markets-batch', pregenerateSlips);
dataEvents.on('update-complete', pregenerateSlips);

const sortSlips = (slips: BuiltSlip[], sort?: string) => {
    const copy = [...slips];
    switch (sort) {
        case 'odds': return copy.sort((a, b) => b.totalOdds - a.totalOdds);
        case 'value': return copy.sort((a, b) => b.valueRatio - a.valueRatio);
        case 'legs': return copy.sort((a, b) => a.legCount - b.legCount);
        default: return copy.sort((a, b) => b.winProbability - a.winProbability);
    }
};

fastify.get<{ Params: { id: string } }>('/api/slips/:id', async (request, reply) => {
    const slip = getSlipById(request.params.id);
    return slip || reply.status(404).send({ error: 'Slip not found' });
});

fastify.get<{ Querystring: { limit?: string } }>('/api/slips/history', async (request) => getRecentSlips(Math.min(200, parseInt(request.query.limit || '50') || 50)));

// Public overview for the home dashboard.
fastify.get('/api/overview', async () => {
    const now = Date.now();
    const today = startOfDay(now);
    const stats = getSystemStats();
    const todayGames = getGames({ from: today, to: today + DAY }).length;
    const weekGames = getGames({ from: today, to: today + 7 * DAY }).length;
    const livePicks = getGlobalTopPicks(500, 0).filter(p => p.source === 'scan');
    return {
        todayGames, weekGames, upcomingGames: stats.gamesUpcoming, outcomesStored: stats.outcomesStored, marketsTracked: stats.marketsTracked,
        aiPicksLive: livePicks.length, scans: stats.totalScans, slipsStored: stats.slipsStored,
        refresh: getRefreshStatus(), horizonDays: settings.get<number>('fixtures.horizonDays')
    };
});

// ---------------------------------------------------------------------------
// Target slips (10x / 20x / 50x) and AI slip analysis
// ---------------------------------------------------------------------------

const targetCache = new Map<string, { at: number; result: any }>();

fastify.get<{ Querystring: { range?: string; from?: string; to?: string; targets?: string; refresh?: string; major?: string } }>('/api/targets', async (request, reply) => {
    const { from, to, key } = resolveRange(request.query);
    const userId = userFromRequest(request)?.userId;
    const targets = (request.query.targets || settings.get<string>('targets.list')).split(',').map(Number).filter(n => n >= 1.5 && n <= 5000).slice(0, 6);
    const majorOnly = request.query.major === undefined ? majorOnlyDefault() : request.query.major === '1';
    const opts = { minLegProbability: settings.get<number>('targets.minLegProbability'), maxLegs: settings.get<number>('targets.maxLegs'), alternates: settings.get<number>('targets.alternates') };
    const cacheKey = JSON.stringify({ key, targets, majorOnly, opts });
    const cached = targetCache.get(cacheKey);
    if (request.query.refresh !== '1' && cached && Date.now() - cached.at < 10 * 60000) return { ...cached.result, cached: true };

    const candidates = getCandidates({ from, to, minOdds: 1.05, maxOdds: 12, minProbability: opts.minLegProbability, isMajor: majorOnly ? isMajorLeague : undefined });
    if (candidates.length === 0) return reply.status(404).send({ error: majorOnly ? 'No major-league games with markets stored for that period. Press Update Data, or widen the period.' : 'No games stored for that period yet.' });
    const aiPicks = currentAiPicks(from, to);
    const built = buildTargetSlips(candidates, aiPicks, targets, opts, key, userId);
    const all = built.flatMap(b => [b.primary, ...b.alternates]).filter((x): x is BuiltSlip => !!x);
    if (all.length) saveSlips(all);
    const games = new Set(candidates.map(c => c.eventId)).size;
    const result = { range: key, from, to, majorOnly, games, poolSize: candidates.length, aiPicks: aiPicks.length, targets: built, generatedAt: Date.now() };
    targetCache.set(cacheKey, { at: Date.now(), result });
    return { ...result, cached: false };
});

const analysisInflight = new Map<string, Promise<any>>();

fastify.post<{ Body: { slipId: string; force?: boolean } }>('/api/slips/analyze', async (request, reply) => {
    const slipId = String(request.body?.slipId || '');
    const slip = getSlipById(slipId);
    if (!slip) return reply.status(404).send({ error: 'Slip not found. Generate it again.' });
    if (slip.analysis && !request.body?.force) return { slipId, analysis: slip.analysis, analyzedAt: slip.analyzedAt, cached: true };
    if (analysisInflight.has(slipId)) return analysisInflight.get(slipId);
    const job = (async () => {
        applyAiOverridesToEnv();
        const { text, model } = await analyzeSlip(slip);
        saveSlipAnalysis(slipId, text);
        return { slipId, analysis: text, model, analyzedAt: Date.now(), cached: false };
    })().finally(() => analysisInflight.delete(slipId));
    analysisInflight.set(slipId, job);
    return job;
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

fastify.get('/api/admin/users', { preHandler: [authorizeAdmin] }, async () => getAllUsers());

fastify.patch<{ Params: { id: string }, Body: { isAdmin?: boolean; isVerified?: boolean; unlock?: boolean } }>('/api/admin/users/:id', { preHandler: [authorizeAdmin] }, async (request, reply) => {
    const target = getUserById(request.params.id);
    if (!target) return reply.status(404).send({ error: 'User not found' });
    if (target.id === (request as AuthedRequest).user!.userId && request.body?.isAdmin === false) {
        return reply.status(400).send({ error: 'You cannot remove your own admin role.' });
    }
    setUserFlags(target.id, request.body || {});
    return { message: 'User updated', user: getUserById(target.id) };
});

fastify.get('/api/admin/stats', { preHandler: [authorizeAdmin] }, async () => ({
    ...getSystemStats(), refresh: getRefreshStatus(), ai: { provider: process.env.AI_PROVIDER, model: process.env.CLAUDE_CODE_MODEL || process.env.CLAUDE_MODEL, effort: process.env.CLAUDE_CODE_EFFORT || 'default' }
}));

fastify.get('/api/admin/settings', { preHandler: [authorizeAdmin] }, async () => ({ values: settings.all(), schema: settings.schema() }));

fastify.put<{ Body: Record<string, unknown> }>('/api/admin/settings', { preHandler: [authorizeAdmin] }, async (request, reply) => {
    const { changed, errors } = settings.update(request.body || {});
    if (changed.some(k => k.startsWith('ai.'))) applyAiOverridesToEnv();
    if (changed.includes('fixtures.refreshMinutes')) rescheduleFixtures();
    if (changed.some(k => k.startsWith('scout.') || k.startsWith('picks.'))) scanCache.clear();
    if (changed.some(k => k.startsWith('slips.') || k.startsWith('picks.'))) slipCache.clear();
    if (changed.some(k => k.startsWith('targets.') || k.startsWith('leagues.') || k.startsWith('picks.'))) { targetCache.clear(); slipCache.clear(); scanCache.clear(); }
    if (Object.keys(errors).length && changed.length === 0) return reply.status(400).send({ error: 'No settings saved', errors });
    return { message: `${changed.length} setting(s) saved`, changed, errors, values: settings.all() };
});

fastify.post<{ Body: { keys?: string[] } }>('/api/admin/settings/reset', { preHandler: [authorizeAdmin] }, async (request) => {
    settings.reset(request.body?.keys);
    applyAiOverridesToEnv();
    rescheduleFixtures();
    scanCache.clear();
    slipCache.clear();
    return { message: 'Settings reset', values: settings.all() };
});

fastify.post('/api/admin/fixtures/refresh', { preHandler: [authorizeAdmin] }, async () => {
    const status = await refreshFixtures('admin');
    return { message: status.lastError ? `Refresh finished with issues: ${status.lastError}` : 'Fixtures refreshed', refresh: status };
});

fastify.get<{ Querystring: { limit?: string } }>('/api/admin/scans', { preHandler: [authorizeAdmin] }, async (request) =>
    getScans(Math.min(parseInt(request.query.limit || '20') || 20, 200)));

fastify.get<{ Params: { id: string } }>('/api/admin/scans/:id/picks', { preHandler: [authorizeAdmin] }, async (request) => getPicksForScan(request.params.id));

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

/** Creates or promotes the admin account named in .env (ADMIN_EMAIL / ADMIN_PASSWORD). */
const seedAdmin = async () => {
    const email = normalizeEmail(process.env.ADMIN_EMAIL);
    const password = process.env.ADMIN_PASSWORD;
    if (!email) return;
    const existing = getUserByEmail(email);
    if (existing) {
        if (!existing.isAdmin || !existing.isVerified) { setUserFlags(existing.id, { isAdmin: true, isVerified: true, unlock: true }); console.log(`🔑 Promoted ${email} to admin`); }
        return;
    }
    if (!password) { console.warn(`⚠️ ADMIN_EMAIL is set but ADMIN_PASSWORD is missing; admin account not created.`); return; }
    saveUser({ id: generateId(), email, passwordHash: await hashPassword(password), isVerified: 1, isAdmin: 1, firstName: process.env.ADMIN_NAME || 'Admin' });
    console.log(`🔑 Admin account created for ${email}`);
};

const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down...`);
    stopBackgroundJobs();
    try { await fastify.close(); } catch { /* ignore */ }
    checkpoint();
    closeDb();
    process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => fastify.log.error({ reason }, 'Unhandled promise rejection'));

const start = async () => {
    try {
        await seedAdmin();
        const port = parseInt(process.env.PORT || '3000');
        await fastify.listen({ port, host: process.env.HOST || '127.0.0.1' });
        console.log(`AI-SportBet Analyst listening on http://localhost:${port}`);
        startBackgroundJobs(getSystemStats().gamesStored > 0);
        setInterval(() => {
            const cp = checkpoint();
            if (cp.walBytes > 64 * 1048576) fastify.log.warn(`WAL is ${(cp.walBytes / 1048576).toFixed(0)} MB after checkpoint (busy=${cp.busy}); a long read may be holding it open`);
        }, 5 * 60 * 1000).unref();
    } catch (err) {
        fastify.log.error(err);
        process.exit(1);
    }
};

start();
