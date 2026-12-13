import { GenerateOptions, GenerateResult, getProvider } from './types';
import { generateWithClaudeCode } from './claudeCode';
import { generateWithAnthropicApi } from './anthropicApi';

export { getProvider } from './types';

/** Route a text-generation request to the provider selected by AI_PROVIDER. */
export async function generate(opts: GenerateOptions): Promise<GenerateResult> {
    switch (getProvider()) {
        case 'anthropic':
            return generateWithAnthropicApi(opts);
        case 'claude-code':
        default:
            return generateWithClaudeCode(opts);
    }
}
