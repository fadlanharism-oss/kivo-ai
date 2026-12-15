import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getR2ObjectWithRange } from "@/lib/r2";

export const runtime = "nodejs";
export const maxDuration = 60;

const ALLOWED_PREFIXES = new Set([
  "raw",
  "brand",
  "proxies",
  "outputs",
  "slides",
]);

function inferContentType(key: string, s3Type?: string): string {
  if (s3Type && s3Type !== "application/octet-stream") return s3Type;
  const lower = key.toLowerCase();
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return s3Type || "application/octet-stream";
}

/**
 * Same-origin media streaming proxy ke Cloudflare R2 via S3 API.
 * Mendukung HTTP Range (206 Partial Content) agar HTML5 <video> dan Remotion <Player>
 * bisa play & seek mulus tanpa pernah menyentuh domain pub-*.r2.dev.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { key: rawSegments } = await context.params;
    const segments = (rawSegments || []).map((s) => decodeURIComponent(s));

    if (
      segments.length < 3 ||
      !ALLOWED_PREFIXES.has(segments[0]) ||
      segments[1] !== user.id ||
      segments.some((s) => !s || s === "." || s === ".." || s.includes("\\"))
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const r2Key = segments.join("/");
    const rangeHeader = request.headers.get("range");

    const obj = await getR2ObjectWithRange({
      r2Key,
      range: rangeHeader,
    });

    if (!obj.Body) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const webStream = obj.Body.transformToWebStream();
    const contentType = inferContentType(r2Key, obj.ContentType);

    const headers = new Headers();
    headers.set("Content-Type", contentType);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, max-age=3600");

    if (typeof obj.ContentLength === "number") {
      headers.set("Content-Length", String(obj.ContentLength));
    }
    if (obj.ContentRange) {
      headers.set("Content-Range", obj.ContentRange);
    }
    if (obj.ETag) {
      headers.set("ETag", obj.ETag);
    }

    const url = new URL(request.url);
    if (url.searchParams.get("download") === "1") {
      const fileName = segments[segments.length - 1] || "kivo-media.mp4";
      headers.set(
        "Content-Disposition",
        `attachment; filename="${fileName.replace(/"/g, "")}"`
      );
    }

    const status = rangeHeader && obj.ContentRange ? 206 : 200;
    return new Response(webStream, { status, headers });
  } catch (err) {
    const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })
      ?.$metadata?.httpStatusCode;
    if (code === 404 || (err as { name?: string })?.name === "NoSuchKey") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (code === 416) {
      return new Response(null, { status: 416 });
    }
    console.error("[api/media] error:", err);
    return NextResponse.json(
      { error: "Gagal mengambil media dari R2" },
      { status: 500 }
    );
  }
}
