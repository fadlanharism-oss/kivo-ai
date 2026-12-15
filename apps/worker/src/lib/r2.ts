import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import { workerEnv } from "./env.js";

let s3Client: S3Client | null = null;

function getR2Client(): S3Client {
  if (!s3Client) {
    if (
      !workerEnv.r2AccountId ||
      !workerEnv.r2AccessKeyId ||
      !workerEnv.r2SecretAccessKey
    ) {
      throw new Error("Kredensial Cloudflare R2 belum lengkap di .env");
    }
    s3Client = new S3Client({
      region: "auto",
      endpoint: `https://${workerEnv.r2AccountId.trim()}.r2.cloudflarestorage.com`,
      forcePathStyle: true,
      credentials: {
        accessKeyId: workerEnv.r2AccessKeyId.trim(),
        secretAccessKey: workerEnv.r2SecretAccessKey.trim(),
      },
      // Wajib untuk Cloudflare R2 pada AWS SDK v3.729+
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return s3Client;
}

export async function downloadFromR2(r2Key: string): Promise<Buffer> {
  const client = getR2Client();
  const res = await client.send(
    new GetObjectCommand({
      Bucket: workerEnv.r2BucketName,
      Key: r2Key,
    })
  );
  if (!res.Body) {
    throw new Error(`Objek R2 kosong atau tidak ditemukan: ${r2Key}`);
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

export async function uploadToR2(
  r2Key: string,
  buffer: Buffer,
  contentType: string
): Promise<{ r2Key: string; publicUrl: string }> {
  const client = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: workerEnv.r2BucketName,
      Key: r2Key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  const publicUrl = workerEnv.r2PublicBaseUrl
    ? `${workerEnv.r2PublicBaseUrl}/${r2Key}`
    : r2Key;

  return { r2Key, publicUrl };
}

/**
 * Mengekstrak R2 object key dari URL publik R2 (https://pub-*.r2.dev/<key>),
 * URL same-origin (/api/media/<key>), atau raw key agar worker selalu mengunduh
 * lewat S3 API (bebas blokir ISP / ERR_CERT_COMMON_NAME_INVALID pada r2.dev).
 */
export function extractR2KeyFromUrl(urlOrKey: string | null | undefined): string | null {
  if (!urlOrKey) return null;
  const trimmed = urlOrKey.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("/api/media/")) {
    return decodeURIComponent(trimmed.slice("/api/media/".length).split("?")[0]);
  }
  if (workerEnv.r2PublicBaseUrl && trimmed.startsWith(workerEnv.r2PublicBaseUrl)) {
    return decodeURIComponent(
      trimmed.slice(workerEnv.r2PublicBaseUrl.length).replace(/^\/+/, "").split("?")[0]
    );
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.endsWith(".r2.dev")) {
      return decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    }
    return null;
  } catch {
    // Raw R2 key (misal "brand/uid/logo.png")
    if (/^(raw|brand|proxies|outputs|slides)\//.test(trimmed)) {
      return trimmed.split("?")[0];
    }
    return null;
  }
}

/**
 * Validasi gambar asli (melindungi dari file palsu/korup) & resize maksimal 768px
 * sebelum dikirim ke Vision AI agar hemat token hingga 70%.
 */
export async function prepareImageForVision(rawBuffer: Buffer): Promise<{
  dataUri: string;
  width: number;
  height: number;
  aspectRatio: string;
}> {
  const image = sharp(rawBuffer, { failOn: "truncated" });
  const meta = await image.metadata();
  if (!meta.width || !meta.height) {
    throw new Error("File gambar tidak valid atau korup");
  }

  const resized = await image
    .rotate() // Ikuti orientasi EXIF kamera HP
    .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();

  const ratio = meta.width / meta.height;
  const aspectRatio =
    ratio > 1.15 ? "landscape" : ratio < 0.85 ? "portrait" : "square";

  return {
    dataUri: `data:image/jpeg;base64,${resized.toString("base64")}`,
    width: meta.width,
    height: meta.height,
    aspectRatio,
  };
}

/**
 * Optimasi foto asli user untuk ditanam langsung ke slide 1080x1350 Playwright (Data URI)
 * agar Playwright tidak perlu request jaringan tambahan saat render.
 */
export async function preparePhotoForSlide(rawBuffer: Buffer): Promise<string> {
  const optimized = await sharp(rawBuffer)
    .rotate()
    .resize({
      width: 1200,
      height: 1500,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 90 })
    .toBuffer();

  return `data:image/jpeg;base64,${optimized.toString("base64")}`;
}
