import { S3Client, HeadBucketCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "ioredis";
import { workerEnv } from "../lib/env.js";

async function main() {
  console.log("🔍 Mengecek koneksi .env Auto-Content Studio (tanpa menampilkan secret)...\n");

  // 1. Cek format key Supabase
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
  const serviceKey = workerEnv.supabaseServiceKey.trim();
  console.log("1) SUPABASE:");
  console.log(`   - URL terisi           : ${workerEnv.supabaseUrl ? "✅" : "❌ kosong"}`);
  console.log(
    `   - Format ANON_KEY      : ${anonKey.startsWith("eyJ") ? "✅ JWT legacy (eyJ...)" : anonKey ? "⚠️ bukan eyJ... (pakai tab Legacy anon, service_role)" : "❌ kosong"}`
  );
  console.log(
    `   - Format SERVICE_KEY   : ${serviceKey.startsWith("eyJ") ? "✅ JWT legacy (eyJ...)" : serviceKey ? "⚠️ bukan eyJ... (pakai tab Legacy anon, service_role)" : "❌ kosong"}`
  );

  if (workerEnv.supabaseUrl && serviceKey) {
    try {
      const sb = createClient(workerEnv.supabaseUrl, serviceKey, {
        auth: { persistSession: false },
      });
      const { error } = await sb.from("brand_kits").select("id").limit(1);
      if (error) {
        console.log(`   - Query tabel brand_kits: ❌ ${error.message}`);
      } else {
        console.log("   - Query tabel brand_kits: ✅ OK (koneksi & tabel siap)");
      }
    } catch (err) {
      console.log(`   - Koneksi Supabase     : ❌ ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Cek Cloudflare R2
  console.log("\n2) CLOUDFLARE R2:");
  const accId = workerEnv.r2AccountId.trim();
  const ak = workerEnv.r2AccessKeyId.trim();
  const sk = workerEnv.r2SecretAccessKey.trim();
  const bucket = workerEnv.r2BucketName.trim();
  console.log(
    `   - R2_ACCOUNT_ID        : ${accId && !accId.includes("http") && !accId.includes(".") ? `✅ panjang ${accId.length} char` : "❌ format salah (harus ID 32 char tanpa https://)"}`
  );
  console.log(`   - R2_ACCESS_KEY_ID     : ${ak ? `✅ panjang ${ak.length} char` : "❌ kosong"}`);
  console.log(
    `   - R2_SECRET_ACCESS_KEY : ${sk.length >= 60 ? `✅ panjang ${sk.length} char` : sk ? `❌ panjang ${sk.length} char (R2 Secret Access Key harus 64 char, bukan 32 char!)` : "❌ kosong"}`
  );
  console.log(`   - R2_BUCKET_NAME       : "${bucket}"`);

  if (accId && ak && sk) {
    try {
      const s3 = new S3Client({
        region: "auto",
        endpoint: `https://${accId}.r2.cloudflarestorage.com`,
        forcePathStyle: true,
        credentials: { accessKeyId: ak, secretAccessKey: sk },
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      console.log("   - HeadBucket R2        : ✅ Bucket ditemukan & token valid");

      const testKey = `_healthcheck/ping-${Date.now()}.txt`;
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: testKey,
          Body: Buffer.from("ok"),
          ContentType: "text/plain",
        })
      );
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: testKey }));
      console.log("   - Test Write/Delete R2 : ✅ Object Read & Write berhasil!");
    } catch (err) {
      const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
      console.log(
        `   - Test R2              : ❌ [${e.$metadata?.httpStatusCode ?? "?"}] ${e.name || "Error"}: ${e.message || String(err)}`
      );
    }
  }

  // 3. Cek Redis
  console.log("\n3) REDIS:");
  const redis = new Redis(workerEnv.redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2500,
    retryStrategy: () => null,
    lazyConnect: true,
  });
  redis.on("error", () => {});
  try {
    await redis.connect();
    const pong = await redis.ping();
    console.log(`   - PING Redis           : ✅ ${pong}`);
    await redis.quit();
  } catch (err) {
    redis.disconnect();
    console.log(
      `   - PING Redis           : ❌ ${err instanceof Error ? err.message : String(err)} (Buka Docker Desktop lalu jalankan: npm run redis:up)`
    );
  }

  // 4. Cek OpenRouter
  console.log("\n4) OPENROUTER:");
  console.log(
    `   - OPENROUTER_API_KEY   : ${workerEnv.openRouterApiKey.startsWith("sk-or-") ? "✅ format sk-or-..." : "❌ kosong / format bukan sk-or-..."}`
  );
  console.log(`   - Vision Model         : ${workerEnv.models.vision}`);
  console.log(`   - Director Model       : ${workerEnv.models.director}`);
}

main().catch((err) => {
  console.error("Error check:env:", err);
  process.exit(1);
});
