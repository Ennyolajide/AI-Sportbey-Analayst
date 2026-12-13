import { CandidatePick } from '../services/sportyBet';
import { PickEntry } from '../services/db';
import { generate } from './providers';

/**
 * Scout: hands Claude a diverse shortlist of upcoming outcomes and asks it to choose a final
 * set, each with a risk level and a one-line reason. Falls back to a score-ranked list if the
 * AI call fails, so the feature degrades instead of breaking.
 */

export interface ScoutSettings {
    minOdds: number;
    maxOdds: number;
    minConfidence: number;
    maxRisk: 'low' | 'medium' | 'high';
    maxPicks: number;
    shortlistSize: number;
    quotas: { banker: number; value: number; booster: number };
    excludeKeywords: string[];
}

export interface ScoutResult {
    picks: PickEntry[];
    overview: string;
    candidatesConsidered: number;
    model: string;
    aiUsed: boolean;
}

const SYSTEM_PROMPT = `You are a Senior Sports Risk Analyst building a shortlist of football bets.

You will receive numbered candidate selections with the bookmaker's odds, the bookmaker's own margin-free probability estimate (p), and the margin the bookmaker is taking on that outcome (lower is a fairer price). Candidates are grouped into price bands: Bankers (short odds), Value (mid odds) and Boosters (longer odds).

Choose a mix that gives the user real options: several Bankers, several Value picks and one or two Boosters where the case is sound. Use your football knowledge of the teams, leagues and match context to prefer selections where p looks understated. Prefer a spread of leagues, markets and kick-off times, never pick more than one selection from the same match, and skip unreliable leagues, youth or reserve sides and friendlies unless the case is strong.

Respond with JSON only, no prose and no code fences, in exactly this shape:
{"overview": "<2-3 sentence summary of the slate and your approach>", "picks": [{"n": <candidate number>, "risk": "Low|Medium|High", "reason": "<one sentence>"}]}`;

const RISK_RANK: Record<string, number> = { low: 0, medium: 1, high: 2 };

// Market families, so the shortlist is not forty copies of the same bet.
const familyOf = (c: CandidatePick) => c.marketId === '18' ? `ou-${c.outcomeName.split(' ')[0].toLowerCase()}` : `m-${c.marketId}`;
const bandOf = (c: CandidatePick) => c.odds < 1.5 ? 'Bankers' : c.odds < 2.6 ? 'Value' : 'Boosters';
const score = (c: CandidatePick) => c.probability - 1.5 * Math.max(0, 1 / c.odds - c.probability);

/**
 * Builds a diverse shortlist across three price bands. Each band has its own probability floor,
 * because a 70% confidence floor can only ever be met by odds under ~1.45. Within a band the
 * candidates are taken round-robin across market families, one selection per match overall.
 */
export const buildShortlist = (all: CandidatePick[], s: ScoutSettings): CandidatePick[] => {
    const kw = s.excludeKeywords.map(k => k.toLowerCase()).filter(Boolean);
    const allowed = all.filter(c => {
        const hay = `${c.league} ${c.homeTeam} ${c.awayTeam}`.toLowerCase();
        return c.odds >= s.minOdds && c.odds <= s.maxOdds && !kw.some(k => hay.includes(k));
    });
    const c0 = s.minConfidence;
    const bands = [
        { items: allowed.filter(c => c.odds < 1.5 && c.probability >= c0), quota: s.quotas.banker },
        { items: allowed.filter(c => c.odds >= 1.5 && c.odds < 2.6 && c.probability >= Math.max(0.38, c0 - 0.3)), quota: s.quotas.value },
        { items: allowed.filter(c => c.odds >= 2.6 && c.probability >= Math.max(0.2, c0 - 0.45)), quota: s.quotas.booster },
    ];

    const usedMatches = new Set<string>();
    const out: CandidatePick[] = [];
    for (const band of bands) {
        const byFamily = new Map<string, CandidatePick[]>();
        for (const c of band.items.sort((a, b) => score(b) - score(a))) {
            if (!byFamily.has(familyOf(c))) byFamily.set(familyOf(c), []);
            byFamily.get(familyOf(c))!.push(c);
        }
        const queues = [...byFamily.values()];
        let taken = 0;
        while (taken < band.quota && queues.some(q => q.length)) {
            for (const q of queues) {
                if (taken >= band.quota) break;
                let c: CandidatePick | undefined;
                while ((c = q.shift()) && usedMatches.has(c.eventId)) { /* skip matches already used */ }
                if (!c) continue;
                usedMatches.add(c.eventId);
                out.push(c);
                taken++;
            }
        }
    }
    return out.slice(0, s.shortlistSize);
};

const extractJson = (text: string): any => {
    const cleaned = text.replace(/```(?:json)?/gi, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('No JSON object in AI response');
    return JSON.parse(cleaned.slice(start, end + 1));
};

const toPick = (c: CandidatePick, risk: string, reason: string): PickEntry => ({
    id: c.id, eventId: c.eventId, homeTeam: c.homeTeam, awayTeam: c.awayTeam, league: c.league,
    marketName: c.marketName, outcomeName: c.outcomeName, marketId: c.marketId, outcomeId: c.outcomeId,
    specifier: c.specifier, odds: c.odds, probability: c.probability, status: 0, startTime: c.startTime,
    reason, riskLevel: risk, source: 'scan'
});

/** Score-ranked picks used when the AI is unavailable. */
const fallbackPicks = (shortlist: CandidatePick[], s: ScoutSettings): PickEntry[] => {
    const riskFor = (c: CandidatePick) => c.odds < 1.5 ? 'Low' : c.odds < 2.6 ? 'Medium' : 'High';
    return shortlist
        .filter(c => RISK_RANK[riskFor(c).toLowerCase()] <= RISK_RANK[s.maxRisk])
        .sort((a, b) => score(b) - score(a))
        .slice(0, s.maxPicks)
        .map(c => toPick(c, riskFor(c), `Selected by value score (AI unavailable): p ${(c.probability * 100).toFixed(0)}% at ${c.odds}.`));
};

export async function scoutGames(candidates: CandidatePick[], s: ScoutSettings): Promise<ScoutResult> {
    const shortlist = buildShortlist(candidates, s);
    if (shortlist.length === 0) {
        return { picks: [], overview: 'No selections met your odds and confidence settings in this period.', candidatesConsidered: 0, model: '-', aiUsed: false };
    }

    const lines: string[] = [];
    let currentBand = '';
    shortlist.forEach((c, i) => {
        const band = bandOf(c);
        if (band !== currentBand) { lines.push(`\n## ${band}`); currentBand = band; }
        const when = new Date(c.startTime).toISOString().slice(5, 16).replace('T', ' ');
        const margin = Math.max(0, 1 / c.odds - c.probability);
        lines.push(`${i + 1}. [${when} UTC] ${c.league}: ${c.homeTeam} vs ${c.awayTeam} | ${c.marketName}: ${c.outcomeName} @ ${c.odds} | p=${(c.probability * 100).toFixed(0)}% margin=${(margin * 100).toFixed(1)}%`);
    });

    try {
        const { text, model } = await generate({
            system: SYSTEM_PROMPT,
            prompt: `Pick up to ${s.maxPicks} selections from these ${shortlist.length} candidates:\n${lines.join('\n')}`
        });
        const parsed = extractJson(text);
        const chosen: PickEntry[] = [];
        const usedMatches = new Set<string>();
        for (const p of parsed.picks || []) {
            const c = shortlist[Number(p.n) - 1];
            if (!c || usedMatches.has(c.eventId)) continue;
            const risk = String(p.risk || 'Medium');
            if ((RISK_RANK[risk.toLowerCase()] ?? 1) > RISK_RANK[s.maxRisk]) continue;
            usedMatches.add(c.eventId);
            chosen.push(toPick(c, risk, String(p.reason || '')));
        }
        return { picks: chosen.slice(0, s.maxPicks), overview: String(parsed.overview || ''), candidatesConsidered: shortlist.length, model, aiUsed: true };
    } catch (e: any) {
        console.error('⚠️ AI scout failed, using score ranking:', e.message);
        return {
            picks: fallbackPicks(shortlist, s),
            overview: `AI analysis was unavailable (${e.message}). These picks are ranked by probability against bookmaker margin instead.`,
            candidatesConsidered: shortlist.length, model: 'fallback', aiUsed: false
        };
    }
}
