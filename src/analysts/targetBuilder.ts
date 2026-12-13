import { CandidatePick } from '../services/sportyBet';
import { PickEntry } from '../services/db';
import { BuiltSlip, SlipLeg } from './slipBuilder';

/**
 * Target slips: for a target multiplier (10x, 20x, 50x) find the combination of legs with the
 * highest chance of landing. For each leg count k the ideal per-leg price is target^(1/k); the
 * best outcome per game near that price is ranked by probability, the top k distinct games are
 * taken, and the k with the best win probability wins. Candidates below the probability floor
 * and markets that are coin-flips by construction are never used.
 */

export interface TargetOptions {
    minLegProbability: number;   // never use a leg below this
    maxLegs: number;
    alternates: number;          // how many runner-up slips to return per target
}

/**
 * Only mainstream, analysable markets go into a target slip. Everything else (half handicaps,
 * odd/even, correct score, minute markets, "win to nil") is excluded even when its probability looks good.
 */
const ALLOWED_MARKETS = new Set([
    '1',   // 1X2
    '10',  // Double Chance
    '11',  // Draw No Bet
    '18',  // Over/Under (full match)
    '29',  // Both teams to score
    '19', '20', // Home / Away team total goals
    '60',  // 1st half 1X2
    '63',  // 1st half Double Chance
    '68',  // 1st half Over/Under
    '75',  // 1st half both teams to score
    '35', '36', '37', '546', '547', // result/goals combos
]);
const USEFUL_LINES: Record<string, RegExp> = {
    '18': /^total=(0\.5|1\.5|2\.5|3\.5|4\.5)$/,
    '19': /^total=(0\.5|1\.5|2\.5)$/, '20': /^total=(0\.5|1\.5|2\.5)$/,
    '68': /^total=(0\.5|1\.5|2\.5)$/,
};
const isAllowed = (c: CandidatePick) => {
    if (!ALLOWED_MARKETS.has(c.marketId)) return false;
    const re = USEFUL_LINES[c.marketId];
    return re ? re.test(c.specifier || '') : true;
};
const margin = (c: CandidatePick) => Math.max(0, 1 / c.odds - c.probability);
const quality = (c: CandidatePick) => c.probability - 1.2 * margin(c);

const riskFor = (p: number) => p >= 0.5 ? 'Low' : p >= 0.25 ? 'Medium' : p >= 0.1 ? 'High' : 'Very High';

const toLeg = (c: CandidatePick & { aiPick?: boolean; reason?: string }): SlipLeg => ({
    id: c.id, eventId: c.eventId, homeTeam: c.homeTeam, awayTeam: c.awayTeam, league: c.league, startTime: c.startTime,
    marketId: c.marketId, marketName: c.marketName, specifier: c.specifier, outcomeId: c.outcomeId, outcomeName: c.outcomeName,
    odds: c.odds, probability: c.probability, aiPick: c.aiPick || undefined, reason: c.reason || undefined
});

const finish = (legs: CandidatePick[], target: number, rangeKey: string, variant: number, userId?: string): BuiltSlip => {
    const slipLegs = legs.map(toLeg).sort((a, b) => a.startTime - b.startTime);
    const totalOdds = legs.reduce((o, c) => o * c.odds, 1);
    const winProbability = legs.reduce((p, c) => p * c.probability, 1);
    return {
        id: `${rangeKey}:target${target}:v${variant}:${Date.now().toString(36)}`,
        userId, rangeKey, strategy: `target-${target}`,
        name: variant === 0 ? `${target}x Target` : `${target}x Alternative ${variant}`,
        description: variant === 0
            ? `The ${legs.length}-leg route to ${target}x with the best chance of landing from major-league games.`
            : `A different ${legs.length}-leg route to ${target}x, in case you prefer other games.`,
        legs: slipLegs, legCount: slipLegs.length,
        totalOdds: Math.round(totalOdds * 100) / 100, winProbability, riskLevel: riskFor(winProbability), targetOdds: target, createdAt: Date.now(),
        fairOdds: winProbability > 0 ? 1 / winProbability : Infinity, valueRatio: totalOdds * winProbability, expectedReturn: totalOdds * winProbability
    };
};

/** Builds one slip for a target from the candidate pool, excluding games in `exclude`. */
const bestForTarget = (pool: (CandidatePick & { aiPick?: boolean })[], target: number, opts: TargetOptions, exclude: Set<string>): CandidatePick[] | null => {
    let best: { legs: CandidatePick[]; prob: number } | null = null;
    for (let k = 2; k <= opts.maxLegs; k++) {
        const perLeg = Math.pow(target, 1 / k);
        if (perLeg < 1.08) continue;                         // legs this short do not exist in practice
        const lo = perLeg * 0.8, hi = perLeg * 1.6;
        // Every allowed outcome in the price band, most likely first. One leg per game is enforced
        // when legs are chosen, not here, so longer prices from the same game stay available for swaps.
        const score = (c: CandidatePick & { aiPick?: boolean }) => c.probability + (c.aiPick ? 0.02 : 0) - 0.5 * margin(c);
        const inBand = pool
            .filter(c => !exclude.has(c.eventId) && c.odds >= lo && c.odds <= hi)
            .sort((a, b) => score(b) - score(a));
        const legs: CandidatePick[] = [];
        const used = new Set<string>();
        for (const c of inBand) { if (legs.length >= k) break; if (!used.has(c.eventId)) { legs.push(c); used.add(c.eventId); } }
        if (legs.length < k) continue;
        const product = () => legs.reduce((o, c) => o * c.odds, 1);
        // Trade the shortest leg up for the most likely unused-game outcome at the price still needed.
        let guard = 0;
        while (product() < target * 0.97 && guard++ < 200) {
            const minIdx = legs.reduce((m, c, i) => (c.odds < legs[m].odds ? i : m), 0);
            const current = legs[minIdx];
            const needed = (target * 0.97 / product()) * current.odds;
            const wantOdds = needed <= hi ? needed : current.odds * 1.15;
            const replacement = inBand.find(c => !used.has(c.eventId) && c.odds >= wantOdds)
                || inBand.find(c => !used.has(c.eventId) && c.odds > current.odds * 1.03);
            if (!replacement) break;
            used.delete(current.eventId);
            legs[minIdx] = replacement;
            used.add(replacement.eventId);
        }
        const ranked = inBand;
        if (process.env.TARGET_DEBUG) console.log(`  target ${target} k=${k} ranked=${ranked.length} swaps=${guard} product=${product().toFixed(2)} minOdds=${Math.min(...legs.map(c => c.odds))} maxOdds=${Math.max(...legs.map(c => c.odds))}`);
        if (product() < target * 0.97) continue;
        const prob = legs.reduce((p, c) => p * c.probability, 1);
        if (!best || prob > best.prob) best = { legs, prob };
    }
    return best?.legs || null;
};

export const buildTargetSlips = (
    candidates: CandidatePick[], aiPicks: PickEntry[], targets: number[], opts: TargetOptions, rangeKey: string, userId?: string
): { target: number; primary: BuiltSlip | null; alternates: BuiltSlip[] }[] => {
    const ai = new Map(aiPicks.map(p => [p.id, p]));
    const pool = candidates
        .filter(c => isAllowed(c) && c.probability >= opts.minLegProbability)
        .map(c => ai.has(c.id) ? { ...c, aiPick: true, reason: ai.get(c.id)!.reason } : c);

    return targets.map(target => {
        const exclude = new Set<string>();
        const primaryLegs = bestForTarget(pool, target, opts, exclude);
        const primary = primaryLegs ? finish(primaryLegs, target, rangeKey, 0, userId) : null;
        const alternates: BuiltSlip[] = [];
        if (primaryLegs) {
            // Alternatives avoid the games already used so the user gets genuinely different routes.
            let used = new Set(primaryLegs.map(c => c.eventId));
            for (let v = 1; v <= opts.alternates; v++) {
                const legs = bestForTarget(pool, target, opts, used);
                if (!legs) break;
                alternates.push(finish(legs, target, rangeKey, v, userId));
                used = new Set([...used, ...legs.map(c => c.eventId)]);
            }
        }
        return { target, primary, alternates };
    });
};
