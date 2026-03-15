import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
dotenv.config();

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
    console.error('API Key not found');
    process.exit(1);
}

const genAI = new GoogleGenerativeAI(apiKey);

async function listModels() {
    try {
        console.log('Fetching available models...');
        // Correct way to list models might differ slightly based on SDK version, 
        // but this is the standard approach for the Node SDK.
        // Actually, the SDK doesn't always expose listModels directly on the main class in all versions.
        // We will try a different approach or just test specific model names.

        // Let's try to just instantiate and run a simple prompt on a few common names.
        const models = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-1.0-pro', 'gemini-pro'];

        for (const modelName of models) {
            console.log(`Testing model: ${modelName}...`);
            try {
                const model = genAI.getGenerativeModel({ model: modelName });
                await model.generateContent('Hello');
                console.log(`✅ SUCCESS: ${modelName} is working!`);
                return; // Exit after finding a working one
            } catch (error: any) {
                console.log(`❌ FAILED: ${modelName}`);
                console.log(JSON.stringify(error, null, 2));
                if (error.response) {
                    console.log('Response Status:', error.response.status);
                    console.log('Response Data:', JSON.stringify(error.response.data));
                }
            }
        }

    } catch (error) {
        console.error('Error listing models:', error);
    }
}

listModels();
