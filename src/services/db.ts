import Database from 'better-sqlite3';
import path from 'path';

const db = new Database(path.join(process.cwd(), 'picks.db'));

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS picks (
    id TEXT PRIMARY KEY,
    homeTeam TEXT NOT NULL,
    awayTeam TEXT NOT NULL,
    marketName TEXT NOT NULL,
    outcomeName TEXT NOT NULL,
    odds REAL NOT NULL,
    probability REAL NOT NULL,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS analyses (
    shareCode TEXT PRIMARY KEY,
    matchesJson TEXT NOT NULL,
    riskReport TEXT NOT NULL,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

export interface PickEntry {
    id: string;
    homeTeam: string;
    awayTeam: string;
    marketName: string;
    outcomeName: string;
    odds: number;
    probability: number;
}

export const saveTopPicks = (picks: PickEntry[]) => {
    const insert = db.prepare(`
        INSERT OR IGNORE INTO picks (id, homeTeam, awayTeam, marketName, outcomeName, odds, probability)
        VALUES (@id, @homeTeam, @awayTeam, @marketName, @outcomeName, @odds, @probability)
    `);

    const insertMany = db.transaction((entries) => {
        for (const entry of entries) insert.run(entry);
    });

    insertMany(picks);
};

export const getGlobalTopPicks = (limit: number = 15): PickEntry[] => {
    return db.prepare(`
        SELECT * FROM picks 
        ORDER BY probability DESC, createdAt DESC 
        LIMIT ?
    `).all(limit) as PickEntry[];
};

export const getAnalysisRecord = (shareCode: string) => {
    const row = db.prepare(`
        SELECT * FROM analyses 
        WHERE shareCode = ?
    `).get(shareCode) as any;
    
    if (row) {
        return {
            shareCode: row.shareCode,
            matches: JSON.parse(row.matchesJson),
            riskReport: row.riskReport
        };
    }
    return null;
};

export const saveAnalysisRecord = (shareCode: string, matches: any[], riskReport: string) => {
    db.prepare(`
        INSERT OR REPLACE INTO analyses (shareCode, matchesJson, riskReport, createdAt)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `).run(shareCode, JSON.stringify(matches), riskReport);
};
