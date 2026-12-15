import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MONOREPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");

// Load .env dari root monorepo (D:\auto-content-studio\.env)
dotenv.config({ path: path.join(MONOREPO_ROOT, ".env") });

// Pastikan cache Playwright & folder temp SELALU berada di dalam folder proyek (Drive D:\)
const defaultPlaywrightPath = path.join(MONOREPO_ROOT, ".playwright-browsers");
const defaultTempDir = path.join(MONOREPO_ROOT, "temp");

if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = defaultPlaywrightPath;
}
if (!process.env.TEMP_DIR) {
  process.env.TEMP_DIR = defaultTempDir;
}

fs.mkdirSync(process.env.TEMP_DIR, { recursive: true });

export const workerEnv = {
  monorepoRoot: MONOREPO_ROOT,
  tempDir: process.env.TEMP_DIR,
  playwrightBrowsersPath: process.env.PLAYWRIGHT_BROWSERS_PATH,
  redisUrl: process.env.REDIS_URL || "redis://127.0.0.1:6379",
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  r2AccountId: process.env.R2_ACCOUNT_ID || "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID || "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "",
  r2BucketName: process.env.R2_BUCKET_NAME || "auto-content-studio",
  r2PublicBaseUrl: (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, ""),
  openRouterApiKey: process.env.OPENROUTER_API_KEY || "",
  openRouterSiteUrl: process.env.OPENROUTER_SITE_URL || "http://127.0.0.1:3000",
  openRouterAppName: process.env.OPENROUTER_APP_NAME || "Kivo",
  canvaClientId: process.env.CANVA_CLIENT_ID?.trim() || "",
  canvaClientSecret: process.env.CANVA_CLIENT_SECRET?.trim() || "",
  canvaMcpUrl:
    process.env.CANVA_MCP_URL?.trim() || "https://api.canva.com/connect/v1/mcp",
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY?.trim() || "",
  models: {
    vision: process.env.OPENROUTER_VISION_MODEL || "google/gemini-3.7-flash",
    gsmVision:
      process.env.OPENROUTER_GSM_VISION_MODEL || "google/gemini-3.7-flash",
    director:
      process.env.OPENROUTER_DIRECTOR_MODEL || "google/gemini-4-hydrogen",
    copy: process.env.OPENROUTER_COPY_MODEL || "google/gemini-4-hydrogen",
  },
};
