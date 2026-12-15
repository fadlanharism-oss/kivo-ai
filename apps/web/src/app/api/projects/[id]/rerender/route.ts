import { NextResponse } from "next/server";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

/**
 * Re-render / Export Ulang Cepat ($0 Biaya AI, 0 Kredit) setelah user melakukan Quick Edit
 * baik untuk Carousel maupun Video (Remotion).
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
      .select("id, type, blueprint_json")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (projErr || !project || !project.blueprint_json) {
      return NextResponse.json(
        { error: "Proyek atau blueprint tidak ditemukan" },
        { status: 404 }
      );
    }

    const isVideo = project.type === "video";
    const jobType = isVideo ? "rerender_video" : "rerender_carousel";

    const admin = createSupabaseAdminClient();
    const { data: jobRow, error: jobErr } = await admin
      .from("render_jobs")
      .insert({
        user_id: user.id,
        project_id: project.id,
        job_type: jobType,
        status: "queued",
        progress_pct: 10,
        current_step: isVideo
          ? "Antrean Export Ulang MP4 Remotion ($0 AI)..."
          : "Antrean Re-render Cepat ($0 AI)...",
        credit_cost: 0,
      })
      .select()
      .single();

    if (jobErr || !jobRow) {
      return NextResponse.json(
        { error: jobErr?.message || "Gagal membuat job re-render" },
        { status: 500 }
      );
    }

    await supabase
      .from("projects")
      .update({ status: "rendering", error_message: null })
      .eq("id", project.id);

    await enqueueContentJob({
      jobType,
      renderJobId: jobRow.id,
      userId: user.id,
      projectId: project.id,
    });

    return NextResponse.json({ renderJob: jobRow });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal memulai re-render";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
