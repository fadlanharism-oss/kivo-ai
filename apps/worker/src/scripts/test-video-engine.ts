/**
 * End-to-End Smoke Test untuk Fase 2 Video Engine (FFmpeg + Remotion):
 * 1. Membuat 2 klip video uji (16:9 bersuara+jeda diam & 9:16 tanpa audio)
 * 2. Menjalankan probeVideo, detectNonSilentSegments, transcodeToRemotionProxy, extractKeyframes, extractAudioForAsr
 * 3. Merender MP4 1080x1920 30fps final menggunakan Remotion (`KivoShortVideo`)
 * 4. Memvalidasi MP4 output dengan ffprobe & mengekstrak 3 frame visual (Hook, Subtitle, CTA)
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_BRAND_TOKENS,
  VideoBlueprintSchema,
  sanitizeVideoBlueprint,
} from "@studio/shared";
import { MONOREPO_ROOT } from "../lib/env.js";
import {
  detectNonSilentSegments,
  extractAudioForAsr,
  extractKeyframes,
  extractThumbnailFrame,
  probeVideo,
  transcodeToRemotionProxy,
} from "../lib/ffmpeg.js";
import { renderVideoWithRemotion } from "../renderers/remotion.renderer.js";

const execFileAsync = promisify(execFile);

async function main() {
  const outDir = path.join(MONOREPO_ROOT, "test-output", "video-e2e");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  console.log("1️⃣ Membuat 2 klip video uji dengan FFmpeg...");
  const clipA = path.join(outDir, "raw-clip-a-landscape.mp4");
  const clipB = path.join(outDir, "raw-clip-b-noaudio.mp4");

  // Clip A: 1280x720 (16:9), 4 detik, ada 1 detik diam -> 2.2 detik bunyi -> 0.8 detik diam
  await execFileAsync("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30:duration=4",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=if(between(t\\,1.0\\,3.2)\\,0.25*sin(2*PI*440*t)\\,0):s=44100:d=4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    clipA,
  ]);

  // Clip B: 720x1280 (9:16), 3 detik, TANPA track audio (uji injeksi audio hening otomatis!)
  await execFileAsync("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "smptehdbars=size=720x1280:rate=25:duration=3",
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    clipB,
  ]);

  console.log("2️⃣ Menjalankan FFmpeg probe, silence detect, proxy 1080x1920, keyframes & ASR audio...");
  const probeA = await probeVideo(clipA);
  const probeB = await probeVideo(clipB);
  console.log("   Clip A probe:", probeA);
  console.log("   Clip B probe:", probeB);

  const nonSilentA = await detectNonSilentSegments(clipA, probeA.durationSec, probeA.hasAudio);
  console.log("   Clip A non-silent intervals:", nonSilentA);
  if (nonSilentA.length === 0) {
    throw new Error("detectNonSilentSegments gagal mendeteksi segmen suara pada Clip A!");
  }

  const proxyA = path.join(outDir, "proxy-a.mp4");
  const proxyB = path.join(outDir, "proxy-b.mp4");
  await transcodeToRemotionProxy({
    inputPath: clipA,
    outputPath: proxyA,
    hasAudio: probeA.hasAudio,
  });
  await transcodeToRemotionProxy({
    inputPath: clipB,
    outputPath: proxyB,
    hasAudio: probeB.hasAudio,
  });

  const proxyAProbe = await probeVideo(proxyA);
  const proxyBProbe = await probeVideo(proxyB);
  console.log("   Proxy A:", proxyAProbe);
  console.log("   Proxy B (audio injected):", proxyBProbe);
  if (proxyAProbe.width !== 1080 || proxyAProbe.height !== 1920 || !proxyBProbe.hasAudio) {
    throw new Error("Proxy transcode gagal menormalkan ke 1080x1920 + audio stereo!");
  }

  const kfs = await extractKeyframes({
    inputPath: proxyA,
    outputDir: path.join(outDir, "kf"),
    durationSec: proxyAProbe.durationSec,
    maxFrames: 3,
  });
  const asrOk = await extractAudioForAsr({
    inputPath: clipA,
    outputPath: path.join(outDir, "asr.mp3"),
  });
  console.log(`   Keyframes extracted: ${kfs.length} | ASR MP3 ok: ${asrOk}`);

  console.log("3️⃣ Merender MP4 1080x1920 final dengan Remotion (KivoShortVideo)...");
  const blueprint = sanitizeVideoBlueprint(
    VideoBlueprintSchema.parse({
      version: 1,
      conceptTitle: "5 Menit Sepatu Bersih Tanpa Ribet",
      brandName: "Kickbrite",
      logoUrl: null,
      fps: 30,
      width: 1080,
      height: 1920,
      subtitleStyle: "bold_pill",
      designTokens: {
        ...DEFAULT_BRAND_TOKENS,
        palette: {
          ...DEFAULT_BRAND_TOKENS.palette,
          primary: "#1B6FE0",
          secondary: "#0F1B2D",
          accent: "#F26B21",
        },
      },
      hookOverlay: {
        eyebrow: "TIPS SEPATU",
        headline: "Sepatu Kotor Sebelum Nongkrong?",
        subheadline: "Tonton trik 5 menit ini sampai habis!",
        durationSec: 2.0,
      },
      ctaOverlay: {
        headline: "Mau Sepatu Kinclong Setiap Hari?",
        buttonLabel: "Coba Kickbrite",
        durationSec: 1.8,
      },
      clips: [
        {
          id: "seg-1",
          sourceAssetId: "clip-a",
          proxyUrl: "http://127.0.0.1/placeholder-a.mp4",
          clipRole: "talking_head",
          trimStartSec: 0.8,
          trimEndSec: 3.4,
          muted: false,
          volume: 1,
          zoomEffect: "none",
          overlayBadge: "STEP 1",
        },
        {
          id: "seg-2",
          sourceAssetId: "clip-b",
          proxyUrl: "http://127.0.0.1/placeholder-b.mp4",
          clipRole: "b_roll",
          trimStartSec: 0,
          trimEndSec: 2.8,
          muted: true,
          volume: 0,
          zoomEffect: "slow_zoom_in",
          overlayBadge: "HASILNYA",
        },
      ],
      captions: [
        {
          id: "cap-1",
          startSec: 2.0,
          endSec: 3.5,
          text: "Sikat halus dengan Kickbrite Foam",
          highlightWord: "Kickbrite Foam",
        },
        {
          id: "cap-2",
          startSec: 3.5,
          endSec: 5.0,
          text: "Langsung bersih tanpa perlu dijemur!",
          highlightWord: "bersih",
        },
      ],
      caption: "Sepatu kotor bukan alasan batal nongkrong!",
      hashtags: ["#kickbrite", "#tipssepatu"],
    })
  );

  const localProxyFiles = new Map<string, string>([
    ["clip-a", proxyA],
    ["clip-b", proxyB],
  ]);

  const finalMp4 = path.join(outDir, "final-kivo-video.mp4");
  const startMs = Date.now();
  await renderVideoWithRemotion({
    blueprint,
    outputPath: finalMp4,
    localProxyFiles,
    onProgress: (p) => {
      if (Math.round(p * 100) % 25 === 0) {
        console.log(`   Remotion render progress: ${Math.round(p * 100)}%`);
      }
    },
  });

  const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
  const finalProbe = await probeVideo(finalMp4);
  const finalSizeKb = Math.round(fs.statSync(finalMp4).size / 1024);
  console.log(
    `\n✅ VIDEO FINAL BERHASIL DIRENDER dalam ${elapsed}s! (${finalSizeKb} KB)`
  );
  console.log("   Final MP4 probe:", finalProbe);

  if (finalProbe.width !== 1080 || finalProbe.height !== 1920 || !finalProbe.hasAudio) {
    throw new Error("Output MP4 final tidak memenuhi standar 1080x1920 + audio!");
  }

  console.log("4️⃣ Mengekstrak 3 snapshot visual (Hook, Subtitle, CTA) untuk inspeksi mata...");
  await extractThumbnailFrame({
    inputPath: finalMp4,
    outputPath: path.join(outDir, "frame-1-hook.jpg"),
    timestampSec: 0.9,
  });
  await extractThumbnailFrame({
    inputPath: finalMp4,
    outputPath: path.join(outDir, "frame-2-subtitle.jpg"),
    timestampSec: 2.8,
  });
  await extractThumbnailFrame({
    inputPath: finalMp4,
    outputPath: path.join(outDir, "frame-3-cta.jpg"),
    timestampSec: 4.8,
  });

  console.log("✅ Semua verifikasi E2E Fase 2 Video LULUS!");
}

main().catch((err) => {
  console.error("❌ E2E Video Engine GAGAL:", err);
  process.exit(1);
});
