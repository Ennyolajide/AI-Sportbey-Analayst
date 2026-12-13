import { generate } from './providers';
import type { SlipLeg } from './slipBuilder';

/**
 * Asks Claude to analyze every leg of a slip as a football analyst would: form, context, the
 * specific market, and whether the bookmaker's probability looks fair. Returns Markdown.
 */

const SYSTEM_PROMPT = `You are a Senior Football Analyst reviewing an accumulator before it is placed.

For each leg you receive the fixture, league, kick-off (UTC), the market and selection, the odds, and the bookmaker's own probability. Use your knowledge of the clubs, their current standing and style, recent form, injuries and suspensions you are aware of, derby and cup dynamics, rotation and motivation, and the specific market mechanics (for example an Over 1.5 needs two goals from either side; a Double Chance covers two of three results).

Write Markdown with:
1. A one-line verdict for the whole slip: Confident / Reasonable / Shaky, and the weakest leg.
2. A section per leg: "### <Home> vs <Away> — <selection> @ <odds>" then 2-4 sentences of analysis, ending with "**Call:** Keep / Swap" and, if Swap, a concrete alternative selection from the same match that you would prefer.
3. A short "Stake guidance" paragraph: this is a multi-leg bet with a stated win chance; say how much of a bankroll (as a percentage) a disciplined bettor would risk.

Be concrete and honest. Do not restate the odds as analysis. Do not promise outcomes.`;

export const analyzeSlip = async (slip: { name: string; totalOdds: number; winProbability: number; legs: SlipLeg[] }): Promise<{ text: string; model: string }> => {
    const lines = slip.legs.map((l, i) => {
        const when = new Date(l.startTime).toISOString().slice(0, 16).replace('T', ' ');
        return `${i + 1}. [${when} UTC] ${l.league}: ${l.homeTeam} vs ${l.awayTeam} | ${l.marketName}: ${l.outcomeName} @ ${l.odds} | bookmaker p=${(l.probability * 100).toFixed(0)}%${l.aiPick ? ' | earlier AI scout pick' : ''}`;
    });
    const prompt = `Slip: ${slip.name}. Total odds ${slip.totalOdds}x. Combined win chance ${(slip.winProbability * 100).toFixed(1)}%.\n\nLegs:\n${lines.join('\n')}`;
    return generate({ system: SYSTEM_PROMPT, prompt });
};
