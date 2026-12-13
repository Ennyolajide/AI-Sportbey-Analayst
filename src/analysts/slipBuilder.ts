import { CandidatePick } from '../services/sportyBet';
import { PickEntry, SlipRecord } from '../services/db';

/**
 * Slip builder: turns the stored outcomes for a period into a set of distinct accumulator slips,
 * each with its win probability (product of the bookmaker's margin-free leg probabilities).
 *
 * Strategies cover price targets (2x to 50x), risk appetites, market themes and time windows,
 * so the user gets real options rather than one greedy combination.
 */

export interface SlipLeg {
    id: string;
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
    aiPick?: boolean;
    reason?: string;
}

export interface BuiltSlip extends SlipRecord {
    legs: SlipLeg[];
    fairOdds: number;      // 1 / winProbability
    valueRatio: number;    // totalOdds * winProbability (1.0 would be a fair price)
    expectedReturn: number; // expected return per 1 unit staked
}

export interface SlipSettings {
    count: number;
    maxLegs: number;
    minLegProbability: number;
    maxOverlap: number;
    targetOdds?: number;
}

type Strategy = {
    key: string;
    name: string;
    description: string;
    target: number;
    minProb: (base: number) => number;
    maxLegs?: number;
    filter?: (c: CandidatePick) => boolean;
    sort: (a: CandidatePick, b: CandidatePick) => number;
};

// Market families used by the themed strategies.
const GOALS_MARKETS = new Set(['18', '29', '19', '20', '68', '75', '90', '95', '26', '27', '28']);
const WINNER_MARKETS = new Set(['1', '10', '11', '12', '13', '60', '63', '64', '83', '85', '86']);
const FIRST_HALF_MARKETS = new Set(['60', '62', '63', '64', '65', '66', '68', '69', '70', '74', '75', '76', '77', '78', '79']);
const COMBO_MARKETS = new Set(['35', '36', '37', '546', '547']);
const EXOTIC_MARKETS = new Set(['47', '900053', '900054', '900055', '8', '62', '52', '21']); // too many outcomes or coin-flips; never auto-slipped

const margin = (c: CandidatePick) => Math.max(0, 1 / c.odds - c.probability);
const quality = (c: CandidatePick) => c.probability - 1.5 * margin(c);
const byProb = (a: CandidatePick, b: CandidatePick) => b.probability - a.probability || margin(a) - margin(b);
const byQuality = (a: CandidatePick, b: CandidatePick) => quality(b) - quality(a);
const byOddsThenQuality = (a: CandidatePick, b: CandidatePick) => b.odds - a.odds || quality(b) - quality(a);
const byFairness = (a: CandidatePick, b: CandidatePick) => margin(a) - margin(b) || b.probability - a.probability;

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const DAY = 86400000;
const isToday = (c: CandidatePick) => c.startTime >= startOfDay(Date.now()) && c.startTime < startOfDay(Date.now()) + DAY;
const isTomorrow = (c: CandidatePick) => c.startTime >= startOfDay(Date.now()) + DAY && c.startTime < startOfDay(Date.now()) + 2 * DAY;
const isWeekend = (c: CandidatePick) => [0, 6].includes(new Date(c.startTime).getDay());

const STRATEGIES: Strategy[] = [
    { key: 'banker-2x', name: 'Banker Double', description: 'Two or three of the surest selections on the slate.', target: 2, minProb: b => Math.max(b, 0.8), maxLegs: 3, sort: byProb },
    { key: 'banker-3x', name: 'Banker Treble', description: 'Short-priced favourites and safe goal lines stacked to about 3x.', target: 3, minProb: b => Math.max(b, 0.78), maxLegs: 5, sort: byProb },
    { key: 'banker-5x', name: 'Steady Fiver', description: 'Highest-probability legs only, built towards 5x.', target: 5, minProb: b => Math.max(b, 0.75), maxLegs: 8, sort: byProb },
    { key: 'fair-5x', name: 'Fair Price 5x', description: 'Legs where the bookmaker takes the thinnest margin.', target: 5, minProb: b => Math.max(b, 0.6), sort: byFairness },
    { key: 'value-5x', name: 'Value 5x', description: 'Best probability-to-margin balance, mid-priced legs.', target: 5, minProb: b => Math.max(b, 0.55), sort: byQuality },
    { key: 'value-10x', name: 'Value 10x', description: 'Balanced legs with fair prices, aiming at a 10x return.', target: 10, minProb: b => Math.max(b, 0.5), sort: byQuality },
    { key: 'value-20x', name: 'Value 20x', description: 'More legs, still favouring fair prices.', target: 20, minProb: b => Math.max(b, 0.5), sort: byQuality },
    { key: 'bold-10x', name: 'Bold 10x', description: 'Fewer, bigger prices. Higher payout, lower hit rate.', target: 10, minProb: b => Math.max(0.3, b - 0.15), maxLegs: 5, sort: byOddsThenQuality },
    { key: 'bold-30x', name: 'Bold 30x', description: 'A handful of strong-odds selections for a big return.', target: 30, minProb: b => Math.max(0.28, b - 0.15), maxLegs: 6, sort: byOddsThenQuality },
    { key: 'moonshot-50x', name: 'Moonshot 50x', description: 'Lottery ticket: the longest reasonable prices combined.', target: 50, minProb: b => Math.max(0.25, b - 0.2), maxLegs: 7, sort: byOddsThenQuality },
    { key: 'goals-only', name: 'Goals Galore', description: 'Only goal markets: totals, both teams to score, team goals.', target: 6, minProb: b => Math.max(b, 0.6), filter: c => GOALS_MARKETS.has(c.marketId), sort: byQuality },
    { key: 'winners-only', name: 'Match Winners', description: 'Only match-result markets: 1X2, double chance, draw no bet.', target: 6, minProb: b => Math.max(b, 0.6), filter: c => WINNER_MARKETS.has(c.marketId), sort: byQuality },
    { key: 'double-chance', name: 'Double Chance Shield', description: 'Double-chance cover bets only. Low odds, high hit rate.', target: 4, minProb: b => Math.max(b, 0.7), filter: c => c.marketId === '10' || c.marketId === '63', sort: byProb },
    { key: 'btts', name: 'Both Teams Score', description: 'Both-teams-to-score and over 1.5 lines in open fixtures.', target: 8, minProb: b => Math.max(b, 0.55), filter: c => c.marketId === '29' || (c.marketId === '18' && c.specifier === 'total=1.5' && c.outcomeName.startsWith('Over')), sort: byQuality },
    { key: 'first-half', name: 'First Half Focus', description: 'Half-time markets only.', target: 6, minProb: b => Math.max(b, 0.55), filter: c => FIRST_HALF_MARKETS.has(c.marketId), sort: byQuality },
    { key: 'combos', name: 'Combo Markets', description: 'Result-and-goals combination markets at fair prices.', target: 8, minProb: b => Math.max(b, 0.45), filter: c => COMBO_MARKETS.has(c.marketId), sort: byQuality },
    { key: 'today', name: "Today's Slip", description: 'Best-quality legs kicking off today.', target: 8, minProb: b => Math.max(b, 0.6), filter: isToday, sort: byQuality },
    { key: 'tomorrow', name: "Tomorrow's Slip", description: 'Best-quality legs kicking off tomorrow.', target: 8, minProb: b => Math.max(b, 0.6), filter: isTomorrow, sort: byQuality },
    { key: 'weekend', name: 'Weekend Special', description: 'Saturday and Sunday fixtures only.', target: 10, minProb: b => Math.max(b, 0.6), filter: isWeekend, sort: byQuality },
    { key: 'ai-safe', name: 'AI Scout Safe', description: 'The AI scout\'s lowest-risk picks combined.', target: 5, minProb: () => 0, filter: c => !!(c as any).aiPick && (c as any).riskLevel !== 'High', sort: byProb },
    { key: 'ai-all', name: 'AI Scout Full', description: 'Every current AI scout pick in one slip.', target: 1000, minProb: () => 0, filter: c => !!(c as any).aiPick, sort: byProb },
];

const riskFor = (p: number) => p >= 0.5 ? 'Low' : p >= 0.25 ? 'Medium' : p >= 0.1 ? 'High' : 'Very High';

/**
 * Greedy accumulator builder: unique games, legs added in order until the target is reached.
 * Legs priced below what is needed to reach the target within the leg limit are skipped, so a
 * "5x" slip is not eight 1.15 bankers that stall at 3x. The floor relaxes if the pool is thin.
 */
const build = (ordered: CandidatePick[], target: number, maxLegs: number, startAt: number = 0): CandidatePick[] => {
    let best: { legs: CandidatePick[]; diff: number } = { legs: [], diff: Infinity };
    const tries = Math.min(6, Math.max(1, ordered.length - 1));
    const floors = [Math.pow(target, 1 / Math.max(2, maxLegs * 0.7)) * 0.92, Math.pow(target, 1 / maxLegs) * 0.95, 1];
    for (const perLegFloor of floors) {
        for (let s = startAt; s < startAt + tries && s < ordered.length; s++) {
            const legs: CandidatePick[] = [];
            const games = new Set<string>();
            let odds = 1;
            for (let i = s; i < ordered.length && legs.length < maxLegs; i++) {
                const c = ordered[i];
                if (games.has(c.eventId)) continue;
                const remaining = maxLegs - legs.length;
                const needPerLeg = Math.pow(target / odds, 1 / remaining);
                // Skip legs too short to get there, unless we are already close enough to finish on this one.
                if (c.odds < Math.min(perLegFloor, needPerLeg * 0.9) && odds * c.odds < target * 0.85) continue;
                if (odds * c.odds > target * 1.4 && legs.length >= 2) continue;
                legs.push(c); games.add(c.eventId); odds *= c.odds;
                const diff = Math.abs(Math.log(odds / target));
                if (odds >= target * 0.85 && diff < best.diff) best = { legs: [...legs], diff };
                if (odds >= target) break;
            }
            if (best.legs.length === 0 && legs.length >= 2) best = { legs, diff: Math.abs(Math.log(odds / target)) };
        }
        if (best.legs.length > 0 && best.diff < Math.abs(Math.log(0.85))) break; // reached at least 85% of target
    }
    return best.legs;
};

const overlap = (a: SlipLeg[], b: SlipLeg[]) => {
    const ids = new Set(a.map(l => l.id));
    const shared = b.filter(l => ids.has(l.id)).length;
    return shared / Math.min(a.length, b.length);
};

const toLeg = (c: CandidatePick): SlipLeg => ({
    id: c.id, eventId: c.eventId, homeTeam: c.homeTeam, awayTeam: c.awayTeam, league: c.league, startTime: c.startTime,
    marketId: c.marketId, marketName: c.marketName, specifier: c.specifier, outcomeId: c.outcomeId, outcomeName: c.outcomeName,
    odds: c.odds, probability: c.probability, aiPick: (c as any).aiPick || undefined, reason: (c as any).reason || undefined
});

const finish = (legs: CandidatePick[], st: Strategy, rangeKey: string, userId: string | undefined, suffix: string = ''): BuiltSlip => {
    const slipLegs = legs.map(toLeg).sort((a, b) => a.startTime - b.startTime);
    const totalOdds = legs.reduce((o, c) => o * c.odds, 1);
    const winProbability = legs.reduce((p, c) => p * c.probability, 1);
    return {
        id: `${rangeKey}:${st.key}${suffix}:${Date.now().toString(36)}`,
        userId, rangeKey, strategy: st.key,
        name: st.name + (suffix ? ` ${suffix}` : ''),
        description: st.description,
        legs: slipLegs, legCount: slipLegs.length,
        totalOdds: Math.round(totalOdds * 100) / 100,
        winProbability,
        riskLevel: riskFor(winProbability),
        targetOdds: st.target < 1000 ? st.target : undefined,
        createdAt: Date.now(),
        fairOdds: winProbability > 0 ? 1 / winProbability : Infinity,
        valueRatio: totalOdds * winProbability,
        expectedReturn: totalOdds * winProbability
    };
};

/**
 * Generates at least `settings.count` distinct slips. AI scout picks (if supplied) are merged into the
 * pool with a quality bonus so they surface first, and get two dedicated slips of their own.
 */
export const buildSlips = (candidates: CandidatePick[], aiPicks: PickEntry[], s: SlipSettings, rangeKey: string, userId?: string): BuiltSlip[] => {
    // Merge AI picks into the pool (flagged), one entry per outcome id.
    const byId = new Map<string, CandidatePick & { aiPick?: boolean; riskLevel?: string; reason?: string }>();
    for (const c of candidates) if (!EXOTIC_MARKETS.has(c.marketId)) byId.set(c.id, c);
    for (const p of aiPicks) {
        const existing = byId.get(p.id);
        const merged = {
            ...(existing || {
                id: p.id, eventId: p.eventId || p.id, homeTeam: p.homeTeam, awayTeam: p.awayTeam, league: p.league || '', startTime: p.startTime,
                marketId: p.marketId, marketName: p.marketName, specifier: p.specifier, outcomeId: p.outcomeId, outcomeName: p.outcomeName,
                odds: p.odds, probability: p.probability, edge: p.probability - 1 / p.odds
            }),
            aiPick: true, riskLevel: p.riskLevel, reason: p.reason
        };
        if (merged.startTime > Date.now()) byId.set(p.id, merged);
    }
    // Keep the pool small: a slip never uses more than one leg per game, so only each game's
    // strongest few outcomes matter. One per market family first, then best overall, AI picks always.
    const perGame = new Map<string, (CandidatePick & { aiPick?: boolean })[]>();
    for (const c of byId.values()) { if (!perGame.has(c.eventId)) perGame.set(c.eventId, []); perGame.get(c.eventId)!.push(c); }
    const pool: (CandidatePick & { aiPick?: boolean })[] = [];
    for (const list of perGame.values()) {
        list.sort((a, b) => quality(b) - quality(a));
        const kept: typeof list = [];
        const families = new Set<string>();
        for (const c of list) { if (c.aiPick) { kept.push(c); families.add(c.marketId); } }
        for (const c of list) { if (kept.length >= 10) break; if (!families.has(c.marketId) && !kept.includes(c)) { kept.push(c); families.add(c.marketId); } }
        for (const c of list) { if (kept.length >= 10) break; if (!kept.includes(c)) kept.push(c); }
        pool.push(...kept);
    }
    // AI-vetted legs sort ahead of equals: nudge their probability for ordering only, computed once.
    const ordering = new Map<string, CandidatePick>();
    for (const c of pool) ordering.set(c.id, c.aiPick ? { ...c, probability: Math.min(0.999, c.probability + 0.03) } : c);
    const sortKey = (c: CandidatePick) => ordering.get(c.id) || c;

    const slips: BuiltSlip[] = [];
    const accept = (slip: BuiltSlip) => {
        if (slip.legs.length < 2 && slip.strategy !== 'ai-all') return false;
        if (slip.legs.length < 1) return false;
        if (slips.some(x => overlap(x.legs, slip.legs) > s.maxOverlap)) return false;
        slips.push(slip);
        return true;
    };

    const runStrategy = (st: Strategy, variant: number, suffix: string) => {
        const minP = st.minProb(s.minLegProbability);
        const ordered = pool
            .filter(c => c.probability >= minP && (!st.filter || st.filter(c)))
            .sort((a, b) => st.sort(sortKey(a), sortKey(b)));
        if (ordered.length === 0) return false;
        if (st.key === 'ai-all') {
            const games = new Set<string>(); const legs: CandidatePick[] = [];
            for (const c of ordered) { if (!games.has(c.eventId) && legs.length < s.maxLegs) { legs.push(c); games.add(c.eventId); } }
            return legs.length >= 2 && accept(finish(legs, st, rangeKey, userId, suffix));
        }
        for (let attempt = 0; attempt < 4; attempt++) {
            const legs = build(ordered, st.target, st.maxLegs ?? s.maxLegs, variant * 3 + attempt * 2);
            if (legs.length >= 2 && accept(finish(legs, st, rangeKey, userId, suffix))) return true;
        }
        return false;
    };

    // Custom target first, in three flavours, when the user asked for one.
    if (s.targetOdds && s.targetOdds >= 1.2) {
        const t = s.targetOdds;
        const custom: Strategy[] = [
            { key: `target-safe`, name: `Target ${t}x · Safe`, description: `Highest-probability route to ${t}x.`, target: t, minProb: b => Math.max(b, 0.6), sort: byProb },
            { key: `target-value`, name: `Target ${t}x · Value`, description: `Fairest prices on the way to ${t}x.`, target: t, minProb: b => Math.max(b, 0.5), sort: byQuality },
            { key: `target-bold`, name: `Target ${t}x · Bold`, description: `Fewest legs to reach ${t}x.`, target: t, minProb: b => Math.max(0.3, b - 0.15), maxLegs: 6, sort: byOddsThenQuality },
        ];
        custom.forEach(st => runStrategy(st, 0, ''));
    }

    // One pass over every strategy, then extra variants until the count is met.
    STRATEGIES.forEach(st => runStrategy(st, 0, ''));
    for (let variant = 1; slips.length < s.count && variant <= 6; variant++) {
        for (const st of STRATEGIES) {
            if (slips.length >= s.count) break;
            if (st.key.startsWith('ai-')) continue;
            runStrategy(st, variant, ['B', 'C', 'D', 'E', 'F', 'G'][variant - 1]);
        }
    }

    return slips.sort((a, b) => b.winProbability - a.winProbability);
};
