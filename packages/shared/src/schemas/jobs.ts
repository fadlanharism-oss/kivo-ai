import { z } from "zod";

export const QUEUE_NAMES = {
  CONTENT_JOBS: "content-jobs",
} as const;

export const CREDIT_COSTS = {
  EXTRACT_GSM: 0,
  GENERATE_CAROUSEL: 1,
  RERENDER_CAROUSEL: 0,
  GENERATE_VIDEO: 3,
  RERENDER_VIDEO: 0,
} as const;

export const FAIR_USE_LIMITS = {
  MAX_PROJECT_UPLOAD_BYTES: 500 * 1024 * 1024, // 500 MB per proyek
  MAX_SINGLE_IMAGE_BYTES: 15 * 1024 * 1024, // 15 MB per foto
  MAX_SINGLE_VIDEO_BYTES: 250 * 1024 * 1024, // 250 MB per video (Fase 2)
  MAX_SINGLE_AUDIO_BYTES: 25 * 1024 * 1024, // 25 MB per musik BGM kustom
  MAX_CAROUSEL_SLIDES: 10,
  RAW_FILE_RETENTION_DAYS: 7,
  ALLOWED_IMAGE_MIME: [
    "image/jpeg",
    "image/png",
    "image/webp",
  ] as readonly string[],
  ALLOWED_VIDEO_MIME: [
    "video/mp4",
    "video/quicktime",
    "video/webm",
  ] as readonly string[],
  ALLOWED_AUDIO_MIME: [
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/mp4",
    "audio/x-m4a",
    "audio/aac",
    "audio/ogg",
  ] as readonly string[],
} as const;

// Estimasi harga per 1 juta token (USD) untuk pencatatan fallback jika OpenRouter tidak mengembalikan cost langsung
export const OPENROUTER_MODEL_PRICING_PER_M: Record<
  string,
  { input: number; output: number }
> = {
  "google/gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "google/gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "google/gemini-3.8-flash": { input: 0.825, output: 4.125 },
  "google/gemini-4-hydrogen": { input: 1.5, output: 7.5 },
  "google/gemini-4-neon": { input: 3.0, output: 15.0 },
  "qwen/qwen3.7-flash": { input: 0.03, output: 0.13 },
  "qwen/qwen3.8-flash": { input: 0.15, output: 0.47 },
  "qwen/qwen3.8-omni-flash": { input: 0.15, output: 0.47 },
  "deepseek/deepseek-v4.1-flash": { input: 0.05, output: 0.48 },
  "deepseek/deepseek-v4.1-flash-1017": { input: 0.15, output: 0.6 },
  "deepseek/deepseek-v4-flash": { input: 0.09, output: 0.18 },
  "deepseek/deepseek-v4-pro": { input: 0.89, output: 1.51 },
  "deepseek/deepseek-v4-pro-0813": { input: 0.55, output: 2.0 },
  "deepseek/deepseek-v3.2": { input: 0.25, output: 0.95 },
  "z-ai/glm-5.3-flash": { input: 0.03, output: 0.1 },
  "z-ai/glm-5.3": { input: 0.2, output: 1.2 },
  "qwen/qwen3-vl-8b-instruct": { input: 0.25, output: 0.75 },
  "qwen/qwen3-vl-235b-a22b-instruct": { input: 0.2, output: 0.88 },
  "deepseek/deepseek-chat-v3.1": { input: 0.25, output: 0.95 },
};

export const JobPayloadSchema = z.discriminatedUnion("jobType", [
  z.object({
    jobType: z.literal("extract_gsm"),
    renderJobId: z.string().uuid(),
    userId: z.string().uuid(),
    brandKitId: z.string().uuid(),
  }),
  z.object({
    jobType: z.literal("generate_carousel"),
    renderJobId: z.string().uuid(),
    userId: z.string().uuid(),
    projectId: z.string().uuid(),
    creditCost: z.number().int().min(0).default(CREDIT_COSTS.GENERATE_CAROUSEL),
  }),
  z.object({
    jobType: z.literal("rerender_carousel"),
    renderJobId: z.string().uuid(),
    userId: z.string().uuid(),
    projectId: z.string().uuid(),
    editInstruction: z.string().min(1).max(2000).optional(),
    targetPageIndices: z.array(z.number().int().min(1).max(20)).optional(),
  }),
  z.object({
    jobType: z.literal("push_to_canva"),
    renderJobId: z.string().uuid(),
    userId: z.string().uuid(),
    projectId: z.string().uuid(),
  }),
  z.object({
    jobType: z.literal("generate_video"),
    renderJobId: z.string().uuid(),
    userId: z.string().uuid(),
    projectId: z.string().uuid(),
    creditCost: z.number().int().min(0).default(CREDIT_COSTS.GENERATE_VIDEO),
  }),
  z.object({
    jobType: z.literal("rerender_video"),
    renderJobId: z.string().uuid(),
    userId: z.string().uuid(),
    projectId: z.string().uuid(),
    editPrompt: z.string().min(1).max(2000).optional(),
  }),
]);

export type JobPayload = z.infer<typeof JobPayloadSchema>;
