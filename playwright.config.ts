import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
 testDir:'./e2e', fullyParallel:false, workers:1, retries:0, timeout:90_000,
 reporter:'list', use:{baseURL:'http://127.0.0.1:4173',trace:'retain-on-failure',...devices['Desktop Chrome']},
 webServer:{command:'npm run start -- --hostname 127.0.0.1 --port 4173',url:'http://127.0.0.1:4173/api/health',reuseExistingServer:false,timeout:120_000,env:{...process.env,DATABASE_URL:'',SESSION_SECRET:'playwright-local-test-secret-with-unique-characters-123456',PGLITE_DIR:'memory://',EMBED_ALLOWED_ORIGINS:'https://partner.example'}},
});
