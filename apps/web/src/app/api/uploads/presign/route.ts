import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { FAIR_USE_LIMITS, sanitizeFilename } from "@studio/shared";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createPresignedPutUrl, getR2PublicUrl } from "@/lib/r2";

const PresignBodySchema = z.object({
  fileName: z.string().min(1).max(200),
  contentType: z.string().min(3).max(100),
  sizeBytes: z.number().int().positive(),
  scope: z.enum(["raw_input", "reference", "brand_source", "brand_logo", "bgm_audio"]),
});

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = PresignBodySchema.parse(await request.json());

    const isImage = FAIR_USE_LIMITS.ALLOWED_IMAGE_MIME.includes(body.contentType);
    const isVideo =
      (body.scope === "raw_input" || body.scope === "reference") &&
      FAIR_USE_LIMITS.ALLOWED_VIDEO_MIME.includes(body.contentType);
    const isAudio =
      body.scope === "bgm_audio" &&
      FAIR_USE_LIMITS.ALLOWED_AUDIO_MIME.includes(body.contentType);

    if (!isImage && !isVideo && !isAudio) {
      return NextResponse.json(
        {
          error:
            "Tipe file tidak didukung. Gunakan JPG/PNG/WebP, video MP4/MOV/WebM, atau audio MP3/WAV/M4A.",
        },
        { status: 400 }
      );
    }

    const maxBytes = isVideo
      ? FAIR_USE_LIMITS.MAX_SINGLE_VIDEO_BYTES
      : isAudio
        ? FAIR_USE_LIMITS.MAX_SINGLE_AUDIO_BYTES
        : FAIR_USE_LIMITS.MAX_SINGLE_IMAGE_BYTES;

    if (body.sizeBytes > maxBytes) {
      return NextResponse.json(
        {
          error: isVideo
            ? "Ukuran per video maksimal 250 MB."
            : isAudio
              ? "Ukuran file musik BGM maksimal 25 MB."
              : "Ukuran per gambar maksimal 15 MB.",
        },
        { status: 400 }
      );
    }

    const prefix =
      body.scope === "raw_input" ||
      body.scope === "reference" ||
      body.scope === "bgm_audio"
        ? `raw/${user.id}`
        : `brand/${user.id}`;
    const safeName = sanitizeFilename(body.fileName);
    const uniqueId = crypto.randomUUID().slice(0, 8);
    const r2Key = `${prefix}/${Date.now()}-${uniqueId}-${safeName}`;

    const uploadUrl = await createPresignedPutUrl({
      r2Key,
      contentType: body.contentType,
      expiresInSec: 600,
    });

    return NextResponse.json({
      uploadUrl,
      r2Key,
      publicUrl: `/api/media/${r2Key}`,
      r2PublicUrl: getR2PublicUrl(r2Key),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal membuat Presigned URL";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
