import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

function getR2Client() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error("Kredensial Cloudflare R2 belum diisi di .env");
  }

  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    // Wajib untuk Cloudflare R2 pada AWS SDK v3.729+ agar Presigned PUT tidak kena error checksum/CORS
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

export function getR2BucketName(): string {
  return process.env.R2_BUCKET_NAME || "auto-content-studio";
}

export function getR2PublicUrl(r2Key: string): string {
  const base = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  return base ? `${base}/${r2Key}` : r2Key;
}

export async function createPresignedPutUrl(params: {
  r2Key: string;
  contentType: string;
  expiresInSec?: number;
}): Promise<string> {
  const client = getR2Client();
  const command = new PutObjectCommand({
    Bucket: getR2BucketName(),
    Key: params.r2Key,
    ContentType: params.contentType,
  });
  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSec ?? 600,
  });
}

export async function uploadBufferToR2(params: {
  r2Key: string;
  buffer: Buffer;
  contentType: string;
}): Promise<{ r2Key: string; publicUrl: string }> {
  const client = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: getR2BucketName(),
      Key: params.r2Key,
      Body: params.buffer,
      ContentType: params.contentType,
    })
  );
  return {
    r2Key: params.r2Key,
    publicUrl: getR2PublicUrl(params.r2Key),
  };
}

export async function downloadObjectFromR2(r2Key: string): Promise<Buffer> {
  const client = getR2Client();
  const res = await client.send(
    new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: r2Key,
    })
  );
  if (!res.Body) {
    throw new Error(`Objek R2 tidak ditemukan: ${r2Key}`);
  }
  return Buffer.from(await res.Body.transformToByteArray());
}

export async function getR2ObjectWithRange(params: {
  r2Key: string;
  range?: string | null;
}) {
  const client = getR2Client();
  return client.send(
    new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: params.r2Key,
      ...(params.range ? { Range: params.range } : {}),
    })
  );
}

/**
 * Mengubah URL publik Cloudflare R2 (https://pub-*.r2.dev/<key>) atau key R2 mentah
 * menjadi URL same-origin (/api/media/<key>) yang disalurkan langsung dari S3 API R2.
 * Ini menghilangkan total error net::ERR_CERT_COMMON_NAME_INVALID pada ISP Indonesia
 * sekaligus mendukung HTTP Range (206) untuk scrubbing video di Remotion Player.
 */
export function toSameOriginMediaUrl(
  urlOrKey: string | null | undefined
): string | null {
  if (!urlOrKey) return null;
  const trimmed = urlOrKey.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("/api/media/")) {
    return trimmed;
  }

  const base = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  if (base && trimmed.startsWith(`${base}/`)) {
    const key = trimmed.slice(base.length + 1).split("?")[0];
    return `/api/media/${key}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.endsWith(".r2.dev")) {
      const key = parsed.pathname.replace(/^\/+/, "");
      return `/api/media/${key}`;
    }
    return trimmed;
  } catch {
    if (/^(raw|brand|proxies|outputs|slides)\//.test(trimmed)) {
      return `/api/media/${trimmed.split("?")[0]}`;
    }
    return trimmed;
  }
}
