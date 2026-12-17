import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { JobPayloadSchema, QUEUE_NAMES } from "@studio/shared";
import { workerEnv } from "./lib/env.js";
import {
  getSupabaseAdmin,
  refundCreditsForJob,
  updateRenderJob,
} from "./lib/supabase.js";
import { processExtractGsmJob } from "./processors/gsm.processor.js";
import {
  processGenerateCarouselJob,
  processPushToCanvaJob,
  processRerenderCarouselJob,
} from "./processors/carousel.processor.js";
import {
  processGenerateVideoJob,
  processRerenderVideoJob,
} from "./processors/video.processor.js";
import { closeRendererBrowser } from "./renderers/playwright.renderer.js";

console.log("🚀 Menyalakan Kivo Worker (Gemini + Canva MCP + FFmpeg/Remotion Video)...");
console.log(`   ├─ Redis: ${workerEnv.redisUrl}`);
console.log(`   ├─ Temp Dir (D:): ${workerEnv.tempDir}`);
console.log(`   └─ Playwright Browsers (D:): ${workerEnv.playwrightBrowsersPath}`);

const connection = new Redis(workerEnv.redisUrl, {
  maxRetriesPerRequest: null,
});

const worker = new Worker(
  QUEUE_NAMES.CONTENT_JOBS,
  async (job) => {
    const payload = JobPayloadSchema.parse(job.data);
    console.log(`[worker] Menerima job ${job.id} (${payload.jobType})`);

    switch (payload.jobType) {
      case "extract_gsm":
        await processExtractGsmJob({
          renderJobId: payload.renderJobId,
          userId: payload.userId,
          brandKitId: payload.brandKitId,
        });
        break;
      case "generate_carousel":
        await processGenerateCarouselJob({
          renderJobId: payload.renderJobId,
          userId: payload.userId,
          projectId: payload.projectId,
        });
        break;
      case "rerender_carousel":
        await processRerenderCarouselJob({
          renderJobId: payload.renderJobId,
          userId: payload.userId,
          projectId: payload.projectId,
          editInstruction: payload.editInstruction,
          targetPageIndices: payload.targetPageIndices,
        });
        break;
      case "push_to_canva":
        await processPushToCanvaJob({
          renderJobId: payload.renderJobId,
          userId: payload.userId,
          projectId: payload.projectId,
        });
        break;
      case "generate_video":
        await processGenerateVideoJob({
          renderJobId: payload.renderJobId,
          userId: payload.userId,
          projectId: payload.projectId,
        });
        break;
      case "rerender_video":
        await processRerenderVideoJob({
          renderJobId: payload.renderJobId,
          userId: payload.userId,
          projectId: payload.projectId,
          editPrompt: payload.editPrompt,
        });
        break;
    }
  },
  {
    connection,
    concurrency: Math.max(
      1,
      Number(
        process.env.WORKER_CONCURRENCY ||
          (process.env.NODE_ENV === "production" ? 1 : 2)
      )
    ),
    lockDuration: 600_000,
    stalledInterval: 60_000,
  }
);

worker.on("completed", (job) => {
  console.log(`[worker] ✅ Job ${job.id} selesai.`);
});

worker.on("failed", async (job, err) => {
  console.error(`[worker] ❌ Job ${job?.id} gagal:`, err.message);
  if (!job) return;

  const parsed = JobPayloadSchema.safeParse(job.data);
  if (!parsed.success) return;
  const payload = parsed.data;

  const maxAttempts = job.opts.attempts ?? 1;
  const errLower = err.message.toLowerCase();
  const isCancelled =
    errLower.includes("dibatalkan") || errLower.includes("cancel");
  const isStalled = errLower.includes("stalled");
  const isFinalFailure =
    isCancelled || isStalled || job.attemptsMade >= maxAttempts;

  if (isCancelled) {
    return;
  }

  if (isFinalFailure) {
    const friendlyError = isStalled
      ? "Render terhenti karena melebihi kapasitas CPU/RAM server cloud. Coba pilih resolusi 720p Cepat atau kurangi durasi video lalu export ulang."
      : err.message;

    await updateRenderJob(payload.renderJobId, {
      status: "failed",
      current_step: "Gagal diproses",
      error_message: friendlyError,
      finished_at: new Date().toISOString(),
    });

    const supabase = getSupabaseAdmin();
    if ("projectId" in payload) {
      const { data: existingProj } = await supabase
        .from("projects")
        .select("blueprint_json")
        .eq("id", payload.projectId)
        .maybeSingle();
      await supabase
        .from("projects")
        .update({
          status: existingProj?.blueprint_json ? "ready" : "failed",
          error_message: friendlyError,
        })
        .eq("id", payload.projectId);
    }
    if ("brandKitId" in payload) {
      await supabase
        .from("brand_kits")
        .update({ status: "failed", error_message: err.message })
        .eq("id", payload.brandKitId);
    }

    if ("creditCost" in payload && payload.creditCost > 0) {
      await refundCreditsForJob({
        userId: payload.userId,
        amount: payload.creditCost,
        renderJobId: payload.renderJobId,
        reason: `refund_on_fail:${payload.jobType}`,
      });
    }
  }
});

async function shutdown() {
  console.log("\n[worker] Menghentikan worker dengan aman...");
  await worker.close();
  await closeRendererBrowser();
  await connection.quit();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
