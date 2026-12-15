import { NextResponse } from "next/server";
import { CREDIT_COSTS } from "@studio/shared";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

/**
 * Mengulang proses generate pada proyek yang gagal tanpa perlu upload ulang video/foto mentah.
 * Proxy FFmpeg & analisis klip yang sudah tersimpan di metadata otomatis digunakan ulang!
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, type, status, blueprint_json")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (projErr || !project) {
      return NextResponse.json(
        { error: "Proyek tidak ditemukan" },
        { status: 404 }
      );
    }

    if (["queued", "analyzing", "rendering"].includes(project.status)) {
      return NextResponse.json(
        { error: "Proyek sedang diproses di worker." },
        { status: 409 }
      );
    }

    const isVideo = project.type === "video";
    // Jika proyek video sudah berhasil sampai blueprint_json dan hanya gagal di tahap render Remotion,
    // langsung jalankan rerender_video (0 kredit & Rp 0 biaya AI)!
    const canResumeRenderOnly = Boolean(isVideo && project.blueprint_json);
    const jobType = canResumeRenderOnly
      ? "rerender_video"
      : isVideo
        ? "generate_video"
        : "generate_carousel";
    const creditCost = canResumeRenderOnly
      ? 0
      : isVideo
        ? CREDIT_COSTS.GENERATE_VIDEO
        : CREDIT_COSTS.GENERATE_CAROUSEL;

    const admin = createSupabaseAdminClient();
    const { data: jobRow, error: jobErr } = await admin
      .from("render_jobs")
      .insert({
        user_id: user.id,
        project_id: project.id,
        job_type: jobType,
        status: "queued",
        progress_pct: 10,
        current_step: canResumeRenderOnly
          ? "Melanjutkan render MP4 Remotion dari blueprint tersimpan ($0 AI)..."
          : isVideo
            ? "Menjalankan ulang Engine Video (memakai proxy tersimpan jika ada)..."
            : "Menjalankan ulang antrean Carousel...",
        credit_cost: creditCost,
      })
      .select()
      .single();

    if (jobErr || !jobRow) {
      return NextResponse.json(
        { error: jobErr?.message || "Gagal membuat render job" },
        { status: 500 }
      );
    }

    if (creditCost > 0) {
      const { error: creditErr } = await admin.rpc("deduct_credits", {
        p_user_id: user.id,
        p_amount: creditCost,
        p_reason: `${jobType}_retry`,
        p_job_id: jobRow.id,
      });

      if (creditErr) {
        await admin.from("render_jobs").delete().eq("id", jobRow.id);
        const isInsufficient = creditErr.message.includes(
          "INSUFFICIENT_CREDITS"
        );
        return NextResponse.json(
          {
            error: isInsufficient
              ? "Saldo kredit tidak mencukupi."
              : creditErr.message,
          },
          { status: isInsufficient ? 402 : 500 }
        );
      }
    }

    await supabase
      .from("projects")
      .update({
        status: canResumeRenderOnly ? "rendering" : "queued",
        error_message: null,
      })
      .eq("id", project.id);

    await enqueueContentJob(
      canResumeRenderOnly
        ? {
            jobType: "rerender_video",
            renderJobId: jobRow.id,
            userId: user.id,
            projectId: project.id,
          }
        : {
            jobType: isVideo ? "generate_video" : "generate_carousel",
            renderJobId: jobRow.id,
            userId: user.id,
            projectId: project.id,
            creditCost,
          }
    );

    return NextResponse.json({
      renderJob: jobRow,
      resumedRenderOnly: canResumeRenderOnly,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal mengulang generate proyek";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
