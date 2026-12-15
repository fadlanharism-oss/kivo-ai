import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const ALLOWED_AUDIO_FILES = new Set([
  "sfx-whoosh.mp3",
  "sfx-pop.mp3",
  "sfx-chime.mp3",
  "bgm-lofi-chill.mp3",
  "bgm-upbeat-pop.mp3",
  "bgm-energetic-tiktok.mp3",
  "bgm-warm-acoustic.mp3",
]);

function resolveAudioDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "public", "audio"),
    path.resolve(process.cwd(), "apps", "web", "public", "audio"),
    path.resolve(process.cwd(), "..", "..", "packages", "video-templates", "assets", "audio"),
    path.resolve(process.cwd(), "packages", "video-templates", "assets", "audio"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

/**
 * Menyajikan paket audio bawaan Kivo (SFX Whoosh/Pop/Chime & 4 BGM bebas royalti)
 * dengan dukungan HTTP Range (206 Partial Content) untuk Remotion <Player> & tombol preview UI.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ file: string }> }
) {
  const { file } = await context.params;
  const cleanName = path.basename(file || "");

  if (!ALLOWED_AUDIO_FILES.has(cleanName)) {
    return NextResponse.json({ error: "Audio preset tidak ditemukan" }, { status: 404 });
  }

  const filePath = path.join(resolveAudioDir(), cleanName);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "File audio belum tersedia" }, { status: 404 });
  }

  const stat = fs.statSync(filePath);
  const range = request.headers.get("range");

  if (range) {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(stat.size - 1, parseInt(match[2], 10)) : stat.size - 1;
      if (start >= stat.size || start > end) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${stat.size}` },
        });
      }
      const chunkSize = end - start + 1;
      const fd = fs.openSync(filePath, "r");
      const chunk = Buffer.alloc(chunkSize);
      try {
        fs.readSync(fd, chunk, 0, chunkSize, start);
      } finally {
        fs.closeSync(fd);
      }
      return new Response(chunk, {
        status: 206,
        headers: {
          "Content-Type": "audio/mpeg",
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Content-Length": String(chunkSize),
          "Cache-Control": "public, max-age=86400",
        },
      });
    }
  }

  const buf = fs.readFileSync(filePath);
  return new Response(buf, {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Accept-Ranges": "bytes",
      "Content-Length": String(stat.size),
      "Cache-Control": "public, max-age=86400",
    },
  });
}
