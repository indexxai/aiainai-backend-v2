import { writeFileSync } from 'node:fs';
import { createMemoryApp } from './memory-app.js';

/**
 * `pnpm dev:memory`: the API on port 4000 with in-memory storage and the stand-in model.
 * For frontend work and demos without MongoDB. Sign-up codes are printed here
 * (and written to CODES_FILE as JSON when set). Everything is lost on restart.
 *
 * Env: OPENAI_API_KEY, ANTHROPIC_API_KEY or OPENROUTER_API_KEY (real models instead of the stand-in; Claude
 * Sonnet for Websites & apps), OPENAI_GPT_MODEL (gpt-4o), OPENAI_IMAGE_MODEL (default: the newest GPT Image model the OpenAI key can use, for real pictures), OPENROUTER_SONNET_MODEL (anthropic/claude-sonnet-5.5), PORT (4000), FAKE_PLAN (free|pro|plus), FAKE_MONTH_DAYS (start on a paid month of FAKE_PLAN, Personal if free, ending in N days; 0 or less: it ended), FAKE_CREDITS (100), DEMO_DELAY_MS (30), DEMO_IMAGE_DELAY_MS (1500), CODES_FILE.
 */
const codes: Record<string, string> = {};
const app = await createMemoryApp({
  plan: process.env.FAKE_PLAN === 'pro' || process.env.FAKE_PLAN === 'plus' ? process.env.FAKE_PLAN : 'free',
  credits: Number(process.env.FAKE_CREDITS ?? 100),
  monthDays: process.env.FAKE_MONTH_DAYS ? Number(process.env.FAKE_MONTH_DAYS) : undefined,
  demoDelayMs: Number(process.env.DEMO_DELAY_MS ?? 30),
  demoImageDelayMs: Number(process.env.DEMO_IMAGE_DELAY_MS ?? 1500),
  browserStepMs: Number(process.env.BROWSER_STEP_MS ?? 1200),
  onCode: (email, code, kind) => {
    codes[`${email}:${kind}`] = code;
    console.log(`[code] ${kind} for ${email}: ${code}`);
    if (process.env.CODES_FILE) writeFileSync(process.env.CODES_FILE, JSON.stringify(codes));
  },
});
const port = Number(process.env.PORT ?? 4000);
await app.listen(port);
console.log(`In-memory API on http://localhost:${port}/api (nothing is saved)`);
