import { S3Client, PutBucketCorsCommand } from "@aws-sdk/client-s3";
import { workerEnv } from "../lib/env.js";

async function main() {
  const accountId = workerEnv.r2AccountId.trim();
  const bucket = workerEnv.r2BucketName.trim();

  if (!accountId || !workerEnv.r2AccessKeyId || !workerEnv.r2SecretAccessKey) {
    throw new Error("Kredensial R2 belum lengkap di .env");
  }

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: {
      accessKeyId: workerEnv.r2AccessKeyId.trim(),
      secretAccessKey: workerEnv.r2SecretAccessKey.trim(),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: [
              "http://localhost:3000",
              "http://127.0.0.1:3000",
              "https://kivo-content-studio.netlify.app",
            ],
            AllowedMethods: ["PUT", "GET", "HEAD"],
            AllowedHeaders: ["*", "content-type", "content-length"],
            ExposeHeaders: ["ETag"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    })
  );

  console.log(`✅ CORS Policy berhasil dipasang pada bucket R2 "${bucket}"!`);
}

main().catch((err) => {
  console.error("❌ Gagal mengatur CORS R2:", err.message || err);
  console.error(
    "   (Jika muncul AccessDenied, pastikan R2 API Token punya izin Admin Read & Write atau atur CORS manual di Cloudflare Dashboard -> R2 -> Bucket Settings -> CORS Policy.)"
  );
  process.exit(1);
});
