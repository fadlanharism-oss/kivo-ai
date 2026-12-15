import { NextResponse } from "next/server";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

/**
 * Push / buat variasi desain baru di akun Canva user via Canva MCP ($0 biaya AI OpenRouter!).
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

    const { data: conn } = await supabase
      .from("canva_connections")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!conn) {
      return NextResponse.json(
        {
          error:
            "Akun Canva belum terhubung. Klik tombol 'Hubungkan Canva' terlebih dahulu.",
        },
        { status: 400 }
      );
    }

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, blueprint_json")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (projErr || !project || !project.blueprint_json) {
      return NextResponse.json(
        { error: "Proyek atau blueprint tidak ditemukan" },
        { status: 404 }
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: jobRow, error: jobErr } = await admin
      .from("render_jobs")
      .insert({
        user_id: user.id,
        project_id: project.id,
        job_type: "push_to_canva",
        status: "queued",
        progress_pct: 10,
        current_step: "Antrean membuat desain kreatif baru di Canva MCP ($0 AI)...",
        credit_cost: 0,
      })
      .select()
      .single();

    if (jobErr || !jobRow) {
      return NextResponse.json(
        { error: jobErr?.message || "Gagal membuat job Canva" },
        { status: 500 }
      );
    }

    await supabase
      .from("projects")
      .update({ status: "rendering", error_message: null })
      .eq("id", project.id);

    await enqueueContentJob({
      jobType: "push_to_canva",
      renderJobId: jobRow.id,
      userId: user.id,
      projectId: project.id,
    });

    return NextResponse.json({ renderJob: jobRow });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal memproses permintaan Canva";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
