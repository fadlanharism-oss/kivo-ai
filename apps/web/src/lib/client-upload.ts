export type UploadScope =
  | "raw_input"
  | "reference"
  | "brand_source"
  | "brand_logo"
  | "bgm_audio";

export interface UploadedMediaResult {
  r2Key: string;
  publicUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export function inferClientMime(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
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
  return "application/octet-stream";
}

function isLocalHostname(): boolean {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname;
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h.startsWith("169.254.") ||
    h.startsWith("192.168.")
  );
}

async function uploadViaPresignedPut(
  file: File,
  scope: UploadScope,
  mimeType: string
): Promise<UploadedMediaResult> {
  const preRes = await fetch("/api/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      contentType: mimeType,
      sizeBytes: file.size,
      scope,
    }),
  });

  const preText = await preRes.text();
  let preJson: Record<string, unknown> = {};
  try {
    preJson = JSON.parse(preText);
  } catch {
    throw new Error(
      `Gagal menyiapkan presigned upload (HTTP ${preRes.status}).`
    );
  }
  if (!preRes.ok) {
    throw new Error(
      (typeof preJson.error === "string" && preJson.error) ||
        `Gagal menyiapkan upload ${file.name}`
    );
  }

  let putRes: Response;
  try {
    putRes = await fetch(String(preJson.uploadUrl), {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file,
    });
  } catch {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    const origin =
      typeof window !== "undefined" ? window.location.origin : "domain ini";
    throw new Error(
      `Gagal mengunggah "${file.name}" (${sizeMb} MB) langsung ke Cloudflare R2. ` +
        `Pastikan CORS Policy bucket R2 sudah mengizinkan origin ${origin} (method PUT), ` +
        `atau pastikan jaringan/ISP tidak memblokir koneksi ke R2.`
    );
  }

  if (!putRes.ok) {
    throw new Error(
      `Upload langsung ke Cloudflare R2 ditolak (HTTP ${putRes.status}). Pastikan CORS & izin bucket R2 aktif.`
    );
  }

  return {
    r2Key: String(preJson.r2Key),
    publicUrl: String(preJson.publicUrl),
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
  };
}

/**
 * Helper upload terpadu untuk seluruh aplikasi Kivo (Video, Foto, GSM, Logo, & BGM).
 * - File <= 4 MB atau di server lokal: lewat `/api/uploads/direct` (same-origin, 0 masalah CORS).
 * - File > 4 MB di produksi (Netlify/Vercel): otomatis lewat Presigned PUT langsung ke R2 (lolos batas 6 MB serverless!).
 * - Jika `/api/uploads/direct` mengembalikan 413 Payload Too Large: otomatis fallback ke Presigned PUT.
 */
export async function uploadMediaFile(
  file: File,
  scope: UploadScope
): Promise<UploadedMediaResult> {
  const mimeType = inferClientMime(file);
  const directLimitBytes = 4 * 1024 * 1024; // 4 MB aman di bawah limit 6 MB Netlify Functions

  if (!isLocalHostname() && file.size > directLimitBytes) {
    return uploadViaPresignedPut(file, scope, mimeType);
  }

  let res: Response;
  try {
    res = await fetch("/api/uploads/direct", {
      method: "POST",
      headers: {
        "Content-Type": mimeType,
        "X-File-Name": encodeURIComponent(file.name),
        "X-File-Scope": scope,
      },
      body: file,
    });
  } catch {
    throw new Error(
      `Koneksi ke server terputus saat mengunggah "${file.name}". Periksa koneksi internet lalu coba lagi.`
    );
  }

  // Fallback otomatis ke Presigned PUT jika serverless host menolak ukuran body (413)
  if (res.status === 413) {
    return uploadViaPresignedPut(file, scope, mimeType);
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `Upload gagal (HTTP ${res.status}): ${text.slice(0, 140) || "Respons server tidak valid"}`
    );
  }

  if (!res.ok) {
    throw new Error(
      (typeof data.error === "string" && data.error) ||
        `Gagal mengunggah ${file.name}`
    );
  }

  return {
    r2Key: String(data.r2Key),
    publicUrl: String(data.publicUrl),
    fileName: file.name,
    mimeType: String(data.mimeType || mimeType),
    sizeBytes: file.size,
  };
}
