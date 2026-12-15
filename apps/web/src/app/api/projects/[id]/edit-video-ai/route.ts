import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

const EditVideoAiSchema = z.object({
  instruction: z
    .string()
    .trim()
    .min(3, "Tulis instruksi revisi minimal 3 karakter")
    .max(2000),
});

/**
 * Revisi timeline, hook, subtitle, transisi, atau musik video menggunakan AI Director
 * lalu langsung sinkronisasi TTS & render ulang MP4 di dalam Kivo.
 */
export async function POST(
  request: Request,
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

    const body = await request.json();
    const parsed = EditVideoAiSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Instruksi tidak valid" },
        { status: 400 }
      );
    }

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, type, blueprint_json")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (projErr || !project || project.type !== "video" || !project.blueprint_json) {
      return NextResponse.json(
        { error: "Proyek video atau blueprint tidak ditemukan" },
        { status: 404 }
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: jobRow, error: jobErr } = await admin
      .from("render_jobs")
      .insert({
        user_id: user.id,
        project_id: project.id,
        job_type: "rerender_video",
        status: "queued",
        progress_pct: 10,
        current_step: "Antrean revisi AI Video Director...",
        credit_cost: 0,
      })
      .select()
      .single();

    if (jobErr || !jobRow) {
      return NextResponse.json(
        { error: jobErr?.message || "Gagal membuat antrean revisi video" },
        { status: 500 }
      );
    }

    await supabase
      .from("projects")
      .update({ status: "rendering", error_message: null })
      .eq("id", project.id);

    await enqueueContentJob({
      jobType: "rerender_video",
      renderJobId: jobRow.id,
      userId: user.id,
      projectId: project.id,
      editPrompt: parsed.data.instruction,
    });

    return NextResponse.json({ renderJob: jobRow });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal memproses revisi AI video";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
