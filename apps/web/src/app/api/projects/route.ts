import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CREDIT_COSTS,
  CarouselBriefSchema,
  FAIR_USE_LIMITS,
  VideoBriefSchema,
} from "@studio/shared";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

const UploadedAssetInputSchema = z.object({
  r2Key: z.string().min(3),
  publicUrl: z.string().min(3),
  fileName: z.string().min(1),
  mimeType: z.string().min(3),
  sizeBytes: z.number().int().positive(),
  role: z.enum(["raw_input", "reference"]),
});

const CreateProjectSchema = z.discriminatedUnion("type", [
  z.object({
    title: z.string().min(2, "Judul proyek minimal 2 karakter").max(120),
    type: z.literal("carousel"),
    brandKitId: z.string().uuid().nullable().optional().default(null),
    brief: CarouselBriefSchema,
    assets: z.array(UploadedAssetInputSchema).max(30).default([]),
  }),
  z.object({
    title: z.string().min(2, "Judul proyek minimal 2 karakter").max(120),
    type: z.literal("video"),
    brandKitId: z.string().uuid().nullable().optional().default(null),
    brief: VideoBriefSchema,
    assets: z.array(UploadedAssetInputSchema).max(20).default([]),
  }),
]);

export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("projects")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ projects: data || [] });
}

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await request.json();
    const input = CreateProjectSchema.parse({
      type: "carousel",
      ...rawBody,
    });

    if (input.type === "video") {
      const rawVideos = input.assets.filter(
        (a) => a.role === "raw_input" && a.mimeType.startsWith("video/")
      );
      if (rawVideos.length === 0) {
        return NextResponse.json(
          {
            error:
              "Unggah minimal 1 video mentah (MP4/MOV/WebM) untuk membuat video otomatis.",
          },
          { status: 400 }
        );
      }
    }

    const totalBytes = input.assets.reduce((acc, a) => acc + a.sizeBytes, 0);
    if (totalBytes > FAIR_USE_LIMITS.MAX_PROJECT_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error:
            "Total ukuran upload melebihi batas fair-use 500 MB per proyek.",
        },
        { status: 400 }
      );
    }

    const isVideo = input.type === "video";
    const creditCost = isVideo
      ? CREDIT_COSTS.GENERATE_VIDEO
      : CREDIT_COSTS.GENERATE_CAROUSEL;
    const jobType = isVideo ? "generate_video" : "generate_carousel";
    const admin = createSupabaseAdminClient();

    // 1. Buat proyek
    const { data: project, error: projErr } = await supabase
      .from("projects")
      .insert({
        user_id: user.id,
        brand_kit_id: input.brandKitId,
        type: input.type,
        title: input.title,
        brief: input.brief,
        status: "queued",
      })
      .select()
      .single();

    if (projErr || !project) {
      return NextResponse.json(
        { error: projErr?.message || "Gagal membuat proyek" },
        { status: 500 }
      );
    }

    // 2. Buat baris render_jobs
    const { data: jobRow, error: jobErr } = await admin
      .from("render_jobs")
      .insert({
        user_id: user.id,
        project_id: project.id,
        job_type: jobType,
        status: "queued",
        progress_pct: 5,
        current_step: isVideo
          ? "Menunggu antrean Engine Video (FFmpeg + Gemini + Remotion)..."
          : "Menunggu giliran antrean worker...",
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

    // 3. Potong kredit secara atomik (rollback jika saldo kurang)
    const { error: creditErr } = await admin.rpc("deduct_credits", {
      p_user_id: user.id,
      p_amount: creditCost,
      p_reason: jobType,
      p_job_id: jobRow.id,
    });

    if (creditErr) {
      await admin.from("projects").delete().eq("id", project.id);
      const isInsufficient = creditErr.message.includes("INSUFFICIENT_CREDITS");
      return NextResponse.json(
        {
          error: isInsufficient
            ? "Saldo kredit tidak mencukupi."
            : creditErr.message,
        },
        { status: isInsufficient ? 402 : 500 }
      );
    }

    // 4. Simpan metadata media_assets (raw file kedaluwarsa otomatis 7 hari)
    if (input.assets.length > 0) {
      const expiresAt = new Date(
        Date.now() + FAIR_USE_LIMITS.RAW_FILE_RETENTION_DAYS * 86_400_000
      ).toISOString();

      await supabase.from("media_assets").insert(
        input.assets.map((a) => ({
          user_id: user.id,
          project_id: project.id,
          role: a.role,
          r2_key: a.r2Key,
          public_url: a.publicUrl,
          file_name: a.fileName,
          mime_type: a.mimeType,
          size_bytes: a.sizeBytes,
          expires_at: expiresAt,
        }))
      );
    }

    // 5. Kirim ke antrean BullMQ
    await enqueueContentJob({
      jobType,
      renderJobId: jobRow.id,
      userId: user.id,
      projectId: project.id,
      creditCost,
    });

    return NextResponse.json({ project, renderJob: jobRow }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal membuat proyek";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
