import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { GenerateOptions, GenerateResult } from './types';

/**
 * Provider: Claude Code CLI in headless (print) mode.
 *
 * Uses the developer's own Claude Code subscription login on this machine.
 * Per Anthropic's usage policy that login is for personal use of Claude Code,
 * so this provider is for local/personal runs only. For anything hosted or
 * shared with other users, set AI_PROVIDER=anthropic and use an API key.
 */

const DEFAULT_MODEL = 'sonnet';
const TIMEOUT_MS = 5 * 60 * 1000;

interface ClaudeCodeResult {
    type: string;
    subtype?: string;
    is_error?: boolean;
    result?: string;
    errors?: string[];
    modelUsage?: Record<string, { outputTokens?: number }>;
}

// Shells expand "~" but Node does not, so handle it for paths copied from a terminal.
const expandHome = (p: string): string =>
    p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p;

const isExecutable = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };

/** Newest Claude Code binary bundled with the VS Code extension, if any. The folder name carries the version. */
const newestExtensionBinary = (): string | null => {
    const roots = [path.join(os.homedir(), '.vscode', 'extensions'), path.join(os.homedir(), '.vscode-insiders', 'extensions'), path.join(os.homedir(), '.cursor', 'extensions')];
    const found: { version: number[]; bin: string }[] = [];
    for (const root of roots) {
        let entries: string[] = [];
        try { entries = fs.readdirSync(root); } catch { continue; }
        for (const name of entries) {
            const m = /^anthropic\.claude-code-(\d+)\.(\d+)\.(\d+)/.exec(name);
            if (!m) continue;
            const bin = path.join(root, name, 'resources', 'native-binary', 'claude');
            if (isExecutable(bin)) found.push({ version: [+m[1], +m[2], +m[3]], bin });
        }
    }
    found.sort((a, b) => b.version[0] - a.version[0] || b.version[1] - a.version[1] || b.version[2] - a.version[2]);
    return found[0]?.bin || null;
};

let resolvedBin: string | null = null;

/**
 * Finds the Claude Code CLI: the configured path if it exists, then `claude` on PATH, then the
 * newest binary shipped with the VS Code extension (its folder name changes on every update).
 */
const resolveBinary = (): string => {
    if (resolvedBin && isExecutable(resolvedBin)) return resolvedBin;
    const candidates: string[] = [];
    if (process.env.CLAUDE_CODE_BIN) candidates.push(expandHome(process.env.CLAUDE_CODE_BIN));
    try { candidates.push(execFileSync('/bin/sh', ['-lc', 'command -v claude'], { encoding: 'utf8' }).trim()); } catch { /* not on PATH */ }
    candidates.push(path.join(os.homedir(), '.local', 'bin', 'claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude');
    const ext = newestExtensionBinary();
    if (ext) candidates.push(ext);
    const hit = candidates.find(c => c && isExecutable(c));
    if (!hit) {
        throw new Error(`Claude Code binary not found. Tried: ${[...new Set(candidates.filter(Boolean))].join(', ')}. Install the CLI (curl -fsSL https://claude.ai/install.sh | bash) or set CLAUDE_CODE_BIN in .env.`);
    }
    if (hit !== process.env.CLAUDE_CODE_BIN) console.log(`🔧 Using Claude Code binary at ${hit}`);
    resolvedBin = hit;
    return hit;
};

export async function generateWithClaudeCode(opts: GenerateOptions): Promise<GenerateResult> {
    const bin = resolveBinary();
    const model = process.env.CLAUDE_CODE_MODEL || DEFAULT_MODEL;
    const effort = process.env.CLAUDE_CODE_EFFORT; // optional: low | medium | high | xhigh | max

    const args = [
        '-p',
        '--output-format', 'json',
        '--model', model,
        '--tools', '',                 // pure text answer, no file/shell tools
        '--max-turns', '1',
        '--no-session-persistence',    // don't write a session to disk
        '--system-prompt', opts.system,
    ];
    if (effort) args.push('--effort', effort);

    // Strip API-key variables so the CLI always falls back to the subscription login.
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;

    const stdout = await new Promise<string>((resolve, reject) => {
        const child = execFile(bin, args, { env, timeout: TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 }, (error, out, err) => {
            if (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code === 'ENOENT') {
                    resolvedBin = null; // binary moved (extension update); re-resolve on the next call
                    return reject(new Error(`Claude Code binary disappeared at "${bin}". It will be looked up again on the next request.`));
                }
                return reject(new Error(`Claude Code exited with an error: ${(err || error.message).toString().trim()}`));
            }
            resolve(out.toString());
        });
        child.stdin?.end(opts.prompt);
    });

    let parsed: ClaudeCodeResult;
    try {
        parsed = JSON.parse(stdout);
    } catch {
        throw new Error(`Claude Code returned non-JSON output: ${stdout.slice(0, 200)}`);
    }

    if (parsed.is_error || parsed.subtype !== 'success') {
        const detail = parsed.result || parsed.errors?.join('; ') || parsed.subtype || 'unknown error';
        throw new Error(`Claude Code error: ${detail}`);
    }

    // Claude Code may report usage for helper models too; the one with the most output did the work.
    const entries = Object.entries(parsed.modelUsage || {});
    const usedModel = entries.find(([name]) => name.includes(model))?.[0]
        || entries.sort((a, b) => (b[1].outputTokens || 0) - (a[1].outputTokens || 0))[0]?.[0];

    return {
        text: (parsed.result || '').trim(),
        model: usedModel || model,
    };
}
