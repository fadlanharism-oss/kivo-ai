import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

const EditCanvaRequestSchema = z.object({
  instruction: z
    .string()
    .trim()
    .min(3, "Tulis instruksi revisi minimal 3 karakter")
    .max(2000),
  targetPageIndices: z
    .array(z.number().int().min(1).max(20))
    .max(20)
    .optional(),
});

/**
 * Revisi desain Canva langsung dari Kivo Studio via Canva MCP + Gemini Vision
 * tanpa perlu membuka tab baru di Canva.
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
    const parsed = EditCanvaRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Instruksi revisi tidak valid" },
        { status: 400 }
      );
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
            "Akun Canva belum terhubung. Hubungkan Canva di Dashboard terlebih dahulu.",
        },
        { status: 400 }
      );
    }

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, canva_design_id")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (projErr || !project) {
      return NextResponse.json(
        { error: "Proyek tidak ditemukan" },
        { status: 404 }
      );
    }

    if (!project.canva_design_id) {
      return NextResponse.json(
        {
          error:
            "Proyek ini belum memiliki desain Canva. Buat desain Canva terlebih dahulu sebelum melakukan revisi.",
        },
        { status: 400 }
      );
    }

    const targetPages =
      parsed.data.targetPageIndices && parsed.data.targetPageIndices.length > 0
        ? Array.from(new Set(parsed.data.targetPageIndices)).sort((a, b) => a - b)
        : undefined;

    const scopeLabel = targetPages
      ? `Slide ${targetPages.join(", ")}`
      : "semua slide";

    const admin = createSupabaseAdminClient();
    const { data: jobRow, error: jobErr } = await admin
      .from("render_jobs")
      .insert({
        user_id: user.id,
        project_id: project.id,
        job_type: "rerender_carousel",
        status: "queued",
        progress_pct: 10,
        current_step: `Mengirim revisi AI (${scopeLabel}) ke Canva MCP...`,
        credit_cost: 0,
      })
      .select()
      .single();

    if (jobErr || !jobRow) {
      return NextResponse.json(
        { error: jobErr?.message || "Gagal membuat antrean revisi Canva" },
        { status: 500 }
      );
    }

    await supabase
      .from("projects")
      .update({ status: "rendering", error_message: null })
      .eq("id", project.id);

    await enqueueContentJob({
      jobType: "rerender_carousel",
      renderJobId: jobRow.id,
      userId: user.id,
      projectId: project.id,
      editInstruction: parsed.data.instruction,
      ...(targetPages ? { targetPageIndices: targetPages } : {}),
    });

    return NextResponse.json({ renderJob: jobRow });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal memproses revisi Canva";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
