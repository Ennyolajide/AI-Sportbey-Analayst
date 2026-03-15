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
