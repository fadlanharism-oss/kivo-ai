import { updateRenderJob } from "../lib/supabase.js";

/**
 * Placeholder terstruktur untuk Fase 2: Engine Video (Keyframes + Auto-Detect + FFmpeg).
 * FFmpeg 9.0.2 sudah terdeteksi siap di komputer lokal.
 */
export async function processGenerateVideoStub(params: {
  renderJobId: string;
  projectId: string;
}): Promise<void> {
  await updateRenderJob(params.renderJobId, {
    status: "failed",
    progress_pct: 0,
    current_step: "Engine Video akan diaktifkan pada Fase 2",
    error_message:
      "Pipeline Video (Keyframes + FFmpeg) dijadwalkan di Fase 2. Kredit otomatis dikembalikan.",
    finished_at: new Date().toISOString(),
  });
  throw new Error("VIDEO_ENGINE_PHASE_2_NOT_ENABLED");
}
