import { parentPort, workerData } from 'worker_threads';
import { getCandidates, getGlobalTopPicks, closeDb } from '../services/db';
import { buildSlips, SlipSettings } from '../analysts/slipBuilder';

/**
 * Slip generation off the main thread. Opens its own read connection to the SQLite file
 * (WAL mode allows concurrent readers) and posts the built slips back to the server.
 */

export interface SlipJob {
    key: string;
    from: number;
    to: number;
    slipSettings: SlipSettings;
    minOdds: number;
    userId?: string;
}

const jobs: SlipJob[] = workerData?.jobs || [];
const results = jobs.map(job => {
    const started = Date.now();
    const candidates = getCandidates({ from: job.from, to: job.to, minOdds: job.minOdds, maxOdds: 15, minProbability: Math.max(0.1, job.slipSettings.minLegProbability - 0.25) });
    const aiPicks = getGlobalTopPicks(500, 0, job.from, job.to).filter(p => p.source === 'scan');
    const slips = candidates.length ? buildSlips(candidates, aiPicks, job.slipSettings, job.key, job.userId) : [];
    return { key: job.key, slips, poolSize: candidates.length, aiPicks: aiPicks.length, ms: Date.now() - started };
});
parentPort?.postMessage(results);
closeDb(); // release the read snapshot so the main connection can checkpoint the WAL
