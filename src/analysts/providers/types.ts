export interface GenerateOptions {
    system: string;
    prompt: string;
}

export interface GenerateResult {
    text: string;
    model: string;
}

export type Provider = 'claude-code' | 'anthropic';

export const getProvider = (): Provider => {
    const value = (process.env.AI_PROVIDER || 'claude-code').toLowerCase();
    if (value === 'anthropic' || value === 'api') return 'anthropic';
    return 'claude-code';
};
