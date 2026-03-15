import axios from 'axios';
import dotenv from 'dotenv';
import { Match } from '../services/sportyBet';

dotenv.config();

// We are using a direct REST call because the SDK was throwing 404s in this specific environment.
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

/**
 * The Analyst function.
 * 
 * Takes formatted match data and asks the AI for a risk assessment.
 */
export async function analyzeRisk(matches: Match[]): Promise<string> {
    if (!matches || matches.length === 0) {
        return "No matches to analyze.";
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return "ERROR: GEMINI_API_KEY is not set in .env file.";
    }

    // Prepare the prompt
    const matchSummary = matches.map(m =>
        `- ${m.homeTeam} vs ${m.awayTeam} -> Bet: ${m.marketName} (${m.outcomeName}) @ Odds ${m.odds}`
    ).join('\n');

    const promptText = `
    You are a Senior Sports Risk Analyst. Analyze the following matches:
    ${matchSummary}

    For each match:
    1. Identify the value based on the specific bet selection.
    2. Flag any "suspicious" elements if possible.
    3. Provide a Risk Level (Low/Medium/High).
    
    Format your response in Markdown.
    `;

    try {
        console.log("🤖 Sending data to Gemini AI (via REST)...");

        const response = await axios.post(
            `${GEMINI_API_URL}?key=${apiKey}`,
            {
                contents: [{
                    parts: [{
                        text: promptText
                    }]
                }]
            },
            {
                headers: {
                    'Content-Type': 'application/json'
                }
            }
        );

        console.log("✅ AI Analysis complete.");

        // Extract the text from the response structure
        const candidates = response.data.candidates;
        if (candidates && candidates.length > 0 && candidates[0].content && candidates[0].content.parts) {
            return candidates[0].content.parts[0].text;
        } else {
            return "No analysis generated (Empty response).";
        }

    } catch (error: any) {
        console.error('❌ Error in AI analysis:', error.message || error);
        if (error.response) {
            console.error('API Error Details:', JSON.stringify(error.response.data, null, 2));
        }
        return `Failed to generate risk report. Details: ${error.message}`;
    }
}
