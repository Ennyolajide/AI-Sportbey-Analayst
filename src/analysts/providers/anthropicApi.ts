import Anthropic from '@anthropic-ai/sdk';
import { GenerateOptions, GenerateResult } from './types';

/**
 * Provider: Anthropic API via the official SDK. Needs ANTHROPIC_API_KEY.
 * This is the path to use for anything hosted or shared with other users.
 */

const DEFAULT_MODEL = 'claude-opus-5-5';

let client: Anthropic | null = null;
const getClient = (): Anthropic => {
    if (!client) client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
    return client;
};

export async function generateWithAnthropicApi(opts: GenerateOptions): Promise<GenerateResult> {
    if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error('ANTHROPIC_API_KEY is not set in .env file.');
    }
    const model = process.env.CLAUDE_MODEL || DEFAULT_MODEL;
    const effort = (['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.CLAUDE_EFFORT || '') ? process.env.CLAUDE_EFFORT : 'high') as 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    // Fast mode: same model and quality, up to 2.5x faster output, billed at 2x. Opus 5.5 only on the Claude API.
    const fast = process.env.CLAUDE_FAST_MODE === 'true' && /opus-5-5/.test(model);

    try {
        const response = await getClient().beta.messages.stream({
            model,
            max_tokens: 16000,
            output_config: { effort },
            ...(fast ? { speed: 'fast' as const } : {}),
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system: opts.system,
            messages: [{ role: 'user', content: opts.prompt }]
        }).finalMessage();

        if (response.stop_reason === 'refusal') {
            const why = response.stop_details?.explanation || 'request declined by safety filters';
            throw new Error(`Claude declined the request: ${why}`);
        }

        const text = response.content
            .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
            .map(block => block.text)
            .join('\n')
            .trim();

        return { text, model: `${response.model}${(response.usage as any)?.speed === 'fast' ? ' (fast)' : ''}` };
    } catch (error: any) {
        if (error instanceof Anthropic.AuthenticationError) {
            throw new Error('invalid Anthropic API key.');
        }
        if (error instanceof Anthropic.RateLimitError) {
            throw new Error('rate limited, try again shortly.');
        }
        if (error instanceof Anthropic.APIError) {
            throw new Error(`Anthropic API error ${error.status}: ${error.message}`);
        }
        throw error;
    }
}
