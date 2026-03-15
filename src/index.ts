import Fastify from 'fastify';
import cors from '@fastify/cors';
import { fetchShareCode } from './services/sportyBet';
import { analyzeRisk } from './analysts/riskAnalyst';
import { saveTopPicks, getGlobalTopPicks, getAnalysisRecord, saveAnalysisRecord } from './services/db';

import path from 'path';
import fastifyStatic from '@fastify/static';

// Initialize Fastify
const fastify = Fastify({
    logger: true // Built-in logging! One of Fastify's best features.
});

// Register Plugins
// Plugins are how we extend Fastify. 'cors' is a standard security plugin.
fastify.register(cors, {
    origin: '*' // Allow all origins for dev simplicity
});

// Serve static files from the 'public' folder
fastify.register(fastifyStatic, {
    root: path.join(__dirname, '../public'),
    prefix: '/', // serve directly at root
});

// Define a Route
// Fastify routes (GET, POST, etc.) are much faster than Express due to internal schema compilation.
// Main Dashboard (served via static plugin)
// fastify.get('/', async (request, reply) => {
//     return { hello: 'AntiGravity System Active' };
// });

// Global Top Picks Endpoint
fastify.get('/api/top-picks', async (request, reply) => {
    return getGlobalTopPicks(15);
});

// The main analysis route
// Example usage: http://localhost:3000/analyze/GCQM6K
// We use ':shareCode' as a route parameter.
fastify.get<{ Params: { shareCode: string } }>('/analyze/:shareCode', async (request, reply) => {
    const { shareCode } = request.params;

    fastify.log.info(`Received analysis request for share code: ${shareCode}`);

    try {
        // Step 0: Check Historical Records
        const record = getAnalysisRecord(shareCode);
        if (record) {
            fastify.log.info(`Permanent record found for ${shareCode}`);
            return {
                ...record,
                matchCount: record.matches.length
            };
        }

        // Step 1: Fetch Data
        const matches = await fetchShareCode(shareCode);

        if (matches.length === 0) {
            return reply.status(404).send({ error: 'No valid games found for this code.' });
        }

        // Step 2: AI Analysis
        const riskReport = await analyzeRisk(matches);

        // Step 3: Persistence - Save Top Picks (Probability > 0.8)
        const topPicks = matches
            .filter(m => m.probability >= 0.8)
            .map(m => ({
                id: m.id,
                homeTeam: m.homeTeam,
                awayTeam: m.awayTeam,
                marketName: m.marketName,
                outcomeName: m.outcomeName,
                odds: m.odds,
                probability: m.probability
            }));
        
        if (topPicks.length > 0) {
            saveTopPicks(topPicks);
        }

        // Step 4: Save Permanent Record
        saveAnalysisRecord(shareCode, matches, riskReport);

        // Step 5: Return Result
        return {
            shareCode,
            matchCount: matches.length,
            matches,
            riskReport
        };

    } catch (error) {
        fastify.log.error(error);
        return reply.status(500).send({ error: 'Internal Server Error' });
    }
});

// Start the server
const start = async () => {
    try {
        await fastify.listen({ port: 3000 });
        console.log('AntiGravity Server listening on http://localhost:3000');
    } catch (err) {
        fastify.log.error(err);
        process.exit(1);
    }
};

start();
