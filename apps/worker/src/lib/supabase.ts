import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { workerEnv } from "./env.js";

let adminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (!adminClient) {
    if (!workerEnv.supabaseUrl || !workerEnv.supabaseServiceKey) {
      throw new Error(
        "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env"
      );
    }
    adminClient = createClient(
      workerEnv.supabaseUrl,
      workerEnv.supabaseServiceKey,
      {
        auth: { persistSession: false, autoRefreshToken: false },
      }
    );
  }
  return adminClient;
}

export async function updateRenderJob(
  renderJobId: string,
  patch: {
    status?: "queued" | "processing" | "completed" | "failed";
    progress_pct?: number;
    current_step?: string;
    error_message?: string | null;
    started_at?: string;
    finished_at?: string;
  }
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("render_jobs")
    .update(patch)
    .eq("id", renderJobId);
  if (error) {
    console.error("[supabase] Gagal update render_jobs:", error.message);
  }
}

export async function recordUsageLog(entry: {
  userId: string;
  projectId?: string | null;
  renderJobId?: string | null;
  provider: string;
  modelId: string;
  taskName: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  computeSeconds: number;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("usage_logs").insert({
    user_id: entry.userId,
    project_id: entry.projectId ?? null,
    render_job_id: entry.renderJobId ?? null,
    provider: entry.provider,
    model_id: entry.modelId,
    task_name: entry.taskName,
    input_tokens: entry.inputTokens,
    output_tokens: entry.outputTokens,
    estimated_cost_usd: entry.estimatedCostUsd,
    compute_seconds: entry.computeSeconds,
  });
  if (error) {
    console.error("[supabase] Gagal simpan usage_logs:", error.message);
  }
}

export async function refundCreditsForJob(params: {
  userId: string;
  amount: number;
  renderJobId: string;
  reason: string;
}): Promise<void> {
  if (params.amount <= 0) return;
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("refund_credits", {
    p_user_id: params.userId,
    p_amount: params.amount,
    p_reason: params.reason,
    p_job_id: params.renderJobId,
  });
  if (error) {
    console.error("[supabase] Gagal refund kredit:", error.message);
  }
}

/**
 * Mengecek apakah user sudah menekan tombol "Batalkan" di Kivo untuk job ini.
 */
export async function isRenderJobCancelled(
  renderJobId: string
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("render_jobs")
    .select("status, error_message")
    .eq("id", renderJobId)
    .maybeSingle();
  if (!data) return false;
  return (
    data.status === "failed" &&
    typeof data.error_message === "string" &&
    data.error_message.toLowerCase().includes("dibatalkan")
  );
}
