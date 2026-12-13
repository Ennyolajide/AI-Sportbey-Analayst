import 'dotenv/config';
import { generate, getProvider } from './analysts/providers';

// Quick connectivity check for whichever provider AI_PROVIDER selects.
async function main() {
    console.log(`Provider: ${getProvider()}`);
    try {
        const { text, model } = await generate({
            system: 'You are terse.',
            prompt: 'Reply with the single word: ready'
        });
        console.log(`✅ SUCCESS: ${model} replied: ${text}`);
    } catch (error: any) {
        console.error(`❌ FAILED: ${error.message}`);
        process.exit(1);
    }
}

main();
