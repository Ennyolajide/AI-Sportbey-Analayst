import { Worker } from 'worker_threads';
import path from 'path';
import type { SlipJob } from '../workers/slipWorker';
import type { BuiltSlip } from '../analysts/slipBuilder';

export interface SlipJobResult { key: string; slips: BuiltSlip[]; poolSize: number; aiPicks: number; ms: number; }

const isTs = __filename.endsWith('.ts');
const workerPath = path.join(__dirname, '..', 'workers', isTs ? 'slipWorker.ts' : 'slipWorker.js');

/**
 * Runs slip jobs in a worker thread so the HTTP server never blocks on them.
 * Under ts-node the worker transpiles its own imports (type-checking already happened in the main process).
 */
export const runSlipJobs = (jobs: SlipJob[], timeoutMs: number = 60000): Promise<SlipJobResult[]> => new Promise((resolve, reject) => {
    const worker = isTs
        ? new Worker(`require('ts-node/register/transpile-only'); require(${JSON.stringify(workerPath)});`, { eval: true, workerData: { jobs } })
        : new Worker(workerPath, { workerData: { jobs } });
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('Slip worker timed out')); }, timeoutMs);
    worker.once('message', (msg: SlipJobResult[]) => { clearTimeout(timer); resolve(msg); });
    worker.once('error', (err) => { clearTimeout(timer); reject(err); });
    worker.once('exit', (code) => { clearTimeout(timer); if (code !== 0) reject(new Error(`Slip worker exited with code ${code}`)); });
});
