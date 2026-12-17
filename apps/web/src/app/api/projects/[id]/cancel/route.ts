import { NextResponse } from "next/server";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { cancelContentJob } from "@/lib/queue";

/**
 * Membatalkan proses render / revisi yang sedang berjalan pada proyek,
 * mengirim sinyal abort ke Kivo Worker (Remotion/Canva), dan membuka kembali studio.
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
      .select("id, status, blueprint_json")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (projErr || !project) {
      return NextResponse.json(
        { error: "Proyek tidak ditemukan" },
        { status: 404 }
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: activeJobs } = await admin
      .from("render_jobs")
      .select("id, status")
      .eq("project_id", project.id)
      .in("status", ["queued", "processing"]);

    const nowIso = new Date().toISOString();
    for (const job of activeJobs || []) {
      await cancelContentJob(job.id);
      await admin
        .from("render_jobs")
        .update({
          status: "failed",
          current_step: "Dibatalkan oleh user",
          error_message: "Proses dibatalkan oleh user.",
          finished_at: nowIso,
        })
        .eq("id", job.id);
    }

    const hasBlueprint = Boolean(project.blueprint_json);
    await admin
      .from("projects")
      .update({
        status: hasBlueprint ? "ready" : "failed",
        error_message: hasBlueprint ? null : "Proses dibatalkan oleh user.",
      })
      .eq("id", project.id);

    return NextResponse.json({
      cancelledCount: (activeJobs || []).length,
      nextStatus: hasBlueprint ? "ready" : "failed",
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal membatalkan proses";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
