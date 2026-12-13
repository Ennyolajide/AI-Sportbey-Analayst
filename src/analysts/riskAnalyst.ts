import { Match } from '../services/sportyBet';
import { generate, getProvider } from './providers';

/**
 * Share-code analysis. Returns a Markdown risk report plus a structured verdict per selection,
 * so the app can build a recommended slip and book it. Falls back to a probability rule if the
 * AI is unavailable or its JSON cannot be read.
 */

export interface Recommendation {
    n: number;            // 1-based index into the matches array
    keep: boolean;
    risk: 'Low' | 'Medium' | 'High';
    reason: string;
}

export interface AnalysisResult {
    report: string;
    recommendations: Recommendation[];
    slipVerdict: string;
    aiUsed: boolean;
    model: string;
}

const SYSTEM_PROMPT = `You are a Senior Sports Risk Analyst reviewing a betting slip someone is about to place.

For each selection you receive the fixture, league, kick-off (UTC), market, pick, odds and the bookmaker's own probability. Use your football knowledge (club quality and style, typical form, derbies, cup rotation, motivation) and the market mechanics to judge each one.

Write a Markdown report: one short paragraph per selection with a Risk Level (Low/Medium/High) and whether you would keep it, then an overall slip verdict. Be concrete; do not restate the odds as analysis.

After the report, on its own line, write exactly:
===JSON===
followed by one JSON object and nothing else:
{"slipVerdict":"<one sentence>","recommendations":[{"n":<selection number>,"keep":true|false,"risk":"Low|Medium|High","reason":"<one sentence>"}]}
Include every selection exactly once. Keep a selection when it is a sound bet at its price; drop it when the risk is high, the league is unreliable, or the market is a coin-flip.`;

const fallback = (matches: Match[], why: string): AnalysisResult => ({
    report: `AI analysis unavailable (${why}). Selections are ranked by the bookmaker's probability instead: those at 72% or above are recommended.`,
    recommendations: matches.map((m, i) => ({ n: i + 1, keep: m.probability >= 0.72, risk: m.probability >= 0.72 ? 'Low' : m.probability >= 0.55 ? 'Medium' : 'High', reason: `Bookmaker probability ${(m.probability * 100).toFixed(0)}% at ${m.odds}.` })),
    slipVerdict: 'Ranked by probability only.',
    aiUsed: false,
    model: 'fallback'
});

const parseTail = (text: string, count: number): { report: string; recommendations: Recommendation[]; slipVerdict: string } | null => {
    const marker = text.lastIndexOf('===JSON===');
    const jsonText = marker >= 0 ? text.slice(marker + 10) : text.slice(text.lastIndexOf('{"'));
    const report = (marker >= 0 ? text.slice(0, marker) : text).replace(/```(?:json)?[\s\S]*$/m, '').trim();
    const start = jsonText.indexOf('{'), end = jsonText.lastIndexOf('}');
    if (start === -1 || end === -1) return null;
    try {
        const obj = JSON.parse(jsonText.slice(start, end + 1));
        const recs: Recommendation[] = [];
        const seen = new Set<number>();
        for (const r of obj.recommendations || []) {
            const n = Number(r.n);
            if (!Number.isInteger(n) || n < 1 || n > count || seen.has(n)) continue;
            seen.add(n);
            const risk = ['Low', 'Medium', 'High'].includes(r.risk) ? r.risk : 'Medium';
            recs.push({ n, keep: !!r.keep, risk, reason: String(r.reason || '').slice(0, 300) });
        }
        if (recs.length === 0) return null;
        return { report, recommendations: recs, slipVerdict: String(obj.slipVerdict || '') };
    } catch { return null; }
};

export async function analyzeRisk(matches: Match[]): Promise<AnalysisResult> {
    if (!matches || matches.length === 0) {
        return { report: 'No matches to analyze.', recommendations: [], slipVerdict: '', aiUsed: false, model: '-' };
    }

    const lines = matches.map((m, i) => {
        const when = new Date(m.startTime).toISOString().slice(0, 16).replace('T', ' ');
        return `${i + 1}. [${when} UTC] ${m.homeTeam} vs ${m.awayTeam} | ${m.marketName}: ${m.outcomeName} @ ${m.odds} | bookmaker p=${(m.probability * 100).toFixed(0)}%`;
    });

    try {
        console.log(`🤖 Analyzing ${matches.length} selections via ${getProvider()}...`);
        const { text, model } = await generate({ system: SYSTEM_PROMPT, prompt: `Selections:\n${lines.join('\n')}` });
        const parsed = parseTail(text, matches.length);
        if (!parsed) {
            console.warn('⚠️ AI response had no readable verdict JSON; using probability fallback for recommendations');
            return { ...fallback(matches, 'no structured verdict'), report: text, aiUsed: true, model };
        }
        // Any selection the model skipped is judged by probability so the slip is complete.
        const covered = new Set(parsed.recommendations.map(r => r.n));
        matches.forEach((m, i) => { if (!covered.has(i + 1)) parsed.recommendations.push({ n: i + 1, keep: m.probability >= 0.72, risk: 'Medium', reason: 'Not covered by the AI; judged by bookmaker probability.' }); });
        parsed.recommendations.sort((a, b) => a.n - b.n);
        console.log(`✅ Analysis complete (${model}): ${parsed.recommendations.filter(r => r.keep).length}/${matches.length} recommended.`);
        return { ...parsed, aiUsed: true, model };
    } catch (error: any) {
        console.error('❌ Error in AI analysis:', error.message || error);
        return fallback(matches, error.message || 'error');
    }
}
