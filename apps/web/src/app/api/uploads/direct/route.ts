import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { FAIR_USE_LIMITS, sanitizeFilename } from "@studio/shared";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uploadBufferToR2 } from "@/lib/r2";

export const runtime = "nodejs";
export const maxDuration = 300;

const VALID_SCOPES = new Set([
  "raw_input",
  "reference",
  "brand_source",
  "brand_logo",
  "bgm_audio",
]);

function inferMimeFromFilename(fileName: string, providedType: string): string {
  const clean = providedType.split(";")[0].trim().toLowerCase();
  if (
    FAIR_USE_LIMITS.ALLOWED_IMAGE_MIME.includes(clean) ||
    FAIR_USE_LIMITS.ALLOWED_VIDEO_MIME.includes(clean) ||
    FAIR_USE_LIMITS.ALLOWED_AUDIO_MIME.includes(clean)
  ) {
    return clean;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".m4a")) return "audio/mp4";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return clean;
}

/**
 * Same-origin upload gambar & video (MP4/MOV/WebM hingga 250 MB) ke Cloudflare R2.
 * Mendukung:
 * 1) Raw binary body (direkomendasikan untuk video besar: Content-Type + X-File-Name + X-File-Scope)
 *    sehingga bebas dari batas parsing multipart FormData dan jauh lebih hemat memori.
 * 2) multipart/form-data (kompatibilitas form gambar kecil).
 */
export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const reqContentType = (request.headers.get("content-type") || "").toLowerCase();
    let fileName = "";
    let scope = "raw_input";
    let mimeType = "";
    let fileBuffer: Buffer;

    if (reqContentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      scope = String(formData.get("scope") || "raw_input");

      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "File media tidak ditemukan" },
          { status: 400 }
        );
      }
      fileName = file.name;
      mimeType = inferMimeFromFilename(file.name, file.type);
      fileBuffer = Buffer.from(await file.arrayBuffer());
    } else {
      // Mode Raw Binary Streaming (bebas error "Failed to parse body as FormData" untuk video >10MB!)
      const rawNameHeader = request.headers.get("x-file-name") || "upload.mp4";
      try {
        fileName = decodeURIComponent(rawNameHeader);
      } catch {
        fileName = rawNameHeader;
      }
      scope = request.headers.get("x-file-scope") || "raw_input";
      mimeType = inferMimeFromFilename(fileName, reqContentType);
      const ab = await request.arrayBuffer();
      fileBuffer = Buffer.from(ab);
    }

    if (fileBuffer.length === 0) {
      return NextResponse.json(
        { error: "File kosong atau gagal terbaca." },
        { status: 400 }
      );
    }

    if (!VALID_SCOPES.has(scope)) {
      return NextResponse.json(
        { error: "Scope upload tidak valid" },
        { status: 400 }
      );
    }

    const isImage = FAIR_USE_LIMITS.ALLOWED_IMAGE_MIME.includes(mimeType);
    const isVideo =
      (scope === "raw_input" || scope === "reference") &&
      FAIR_USE_LIMITS.ALLOWED_VIDEO_MIME.includes(mimeType);
    const isAudio =
      scope === "bgm_audio" &&
      FAIR_USE_LIMITS.ALLOWED_AUDIO_MIME.includes(mimeType);

    if (!isImage && !isVideo && !isAudio) {
      return NextResponse.json(
        {
          error:
            scope === "bgm_audio"
              ? `Tipe file audio "${mimeType || fileName}" tidak didukung. Gunakan MP3, WAV, M4A, atau OGG.`
              : scope === "raw_input" || scope === "reference"
                ? `Tipe file "${mimeType || fileName}" tidak didukung. Gunakan gambar (JPG/PNG/WebP) atau video (MP4/MOV/WebM).`
                : "Tipe file untuk Brand Kit harus gambar JPG, PNG, atau WebP.",
        },
        { status: 400 }
      );
    }

    const maxBytes = isVideo
      ? FAIR_USE_LIMITS.MAX_SINGLE_VIDEO_BYTES
      : isAudio
        ? FAIR_USE_LIMITS.MAX_SINGLE_AUDIO_BYTES
        : FAIR_USE_LIMITS.MAX_SINGLE_IMAGE_BYTES;

    if (fileBuffer.length > maxBytes) {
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
      scope === "raw_input" || scope === "reference" || scope === "bgm_audio"
        ? `raw/${user.id}`
        : `brand/${user.id}`;
    const safeName = sanitizeFilename(fileName);
    const uniqueId = crypto.randomUUID().slice(0, 8);
    const r2Key = `${prefix}/${Date.now()}-${uniqueId}-${safeName}`;

    const uploaded = await uploadBufferToR2({
      r2Key,
      buffer: fileBuffer,
      contentType: mimeType,
    });

    return NextResponse.json({
      r2Key: uploaded.r2Key,
      publicUrl: `/api/media/${uploaded.r2Key}`,
      fileName,
      mimeType,
      sizeBytes: fileBuffer.length,
    });
  } catch (err) {
    console.error("[api/uploads/direct] error:", err);
    const message =
      err instanceof Error ? err.message : "Gagal upload ke Cloudflare R2";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
