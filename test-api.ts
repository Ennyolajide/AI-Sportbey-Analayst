import { fetchShareCode } from './src/services/sportyBet';

async function test() {
    const codes = ['ZCF0WD', 'JP9RN2'];
    for (const code of codes) {
        console.log(`Testing share code ${code}...`);
        try {
            const matches = await fetchShareCode(code);
            console.log(`Result for ${code}: length ${matches.length}`);
            if (matches.length > 0) {
                console.log('✅ Success!');
            } else {
                console.log('❌ No matches found or still blocked.');
            }
        } catch (e) {
            console.error(`Test for ${code} failed with error:`, e);
        }
        console.log('---');
    }
}

test();
