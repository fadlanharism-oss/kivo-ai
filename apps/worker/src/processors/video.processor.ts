import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  APPROVED_GOOGLE_FONTS,
  BrandDesignTokensSchema,
  DEFAULT_BRAND_TOKENS,
  DEFAULT_VIDEO_AUDIO_MIX,
  VideoBlueprintSchema,
  VideoBriefSchema,
  computeVideoDurationSec,
  sanitizeVideoBlueprint,
  type BrandDesignTokens,
  type VideoBlueprint,
} from "@studio/shared";
import { workerEnv } from "../lib/env.js";
import {
  detectNonSilentSegments,
  extractAudioForAsr,
  extractKeyframes,
  extractThumbnailFrame,
  probeVideo,
  transcodeToRemotionProxy,
} from "../lib/ffmpeg.js";
import { callOpenRouterJson } from "../lib/openrouter.js";
import {
  downloadFromR2,
  extractR2KeyFromUrl,
  prepareImageForVision,
  uploadToR2,
} from "../lib/r2.js";
import {
  getSupabaseAdmin,
  isRenderJobCancelled,
  updateRenderJob,
} from "../lib/supabase.js";
import { buildSyncedVoiceoverTrack } from "../lib/tts.js";
import { renderVideoWithRemotion } from "../renderers/remotion.renderer.js";

const ClipAnalysisSchema = z.object({
  clipRole: z
    .enum(["talking_head", "b_roll", "product_hero", "closing"])
    .default("b_roll"),
  visualSummary: z.string().min(3).max(400),
  hasSpeech: z.boolean().default(false),
  speechSegments: z
    .array(
      z.object({
        startSec: z.number().min(0),
        endSec: z.number().positive(),
        text: z.string().min(1).max(160),
      })
    )
    .max(40)
    .default([]),
});

const ReferencePacingSchema = z.object({
  pacingNotes: z.string().max(600).default(""),
});

const clampNumber = (min: number, max: number, fallback: number) =>
  z.preprocess((val) => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }, z.number().min(min).max(max));

const VideoDirectorPlanSchema = z.object({
  conceptTitle: z.string().trim().min(2).max(160),
  designTokens: BrandDesignTokensSchema.optional(),
  hookOverlay: z.object({
    eyebrow: z.string().trim().max(60).optional().default(""),
    headline: z.string().trim().min(2).max(120),
    subheadline: z.string().trim().max(160).optional().default(""),
    durationSec: clampNumber(1.5, 7, 3.2),
  }),
  ctaOverlay: z.object({
    headline: z.string().trim().max(100).optional().default(""),
    buttonLabel: z.string().trim().min(1).max(60).default("Cek Link di Bio"),
    durationSec: clampNumber(1.5, 5, 2.6),
  }),
  clips: z
    .array(
      z.object({
        sourceAssetId: z.string().trim().min(1),
        clipRole: z
          .enum(["talking_head", "b_roll", "product_hero", "closing"])
          .catch("b_roll"),
        trimStartSec: z.coerce.number().min(0).default(0),
        trimEndSec: z.coerce.number().positive(),
        muted: z.boolean().default(false),
        zoomEffect: z
          .enum(["none", "slow_zoom_in", "slow_zoom_out"])
          .catch("none"),
        overlayBadge: z.string().trim().max(48).optional().default(""),
      })
    )
    .min(1)
    .max(20),
  captions: z
    .array(
      z.object({
        startSec: z.coerce.number().min(0),
        endSec: z.coerce.number().positive(),
        text: z.string().trim().min(1).max(160),
        highlightWord: z.string().trim().max(50).optional().default(""),
      })
    )
    .max(80)
    .default([]),
  caption: z.string().trim().min(10).max(2200),
  hashtags: z.array(z.string().trim().min(2).max(60)).max(20).default([]),
});

interface PreparedClip {
  assetId: string;
  fileName: string;
  proxyLocalPath: string;
  proxyUrl: string;
  durationSec: number;
  hasAudio: boolean;
  nonSilentSegments: Array<{ startSec: number; endSec: number }>;
  analysis: z.infer<typeof ClipAnalysisSchema>;
}

/**
 * Pipeline Lengkap Fase 2 (Hybrid FFmpeg + Gemini 3.7 Flash + Gemini 4 Hydrogen + Remotion):
 * 1. FFmpeg normalisasi 1080x1920 30fps proxy MP4 + silence detect + keyframes + audio ASR
 * 2. Gemini 3.7 Flash multimodal analisis visual & transkripsi ucapan
 * 3. Gemini 4 Hydrogen menyusun VideoBlueprint (EDL timeline, hook, subtitle, CTA, caption)
 * 4. Remotion merender MP4 final 9:16 + thumbnail -> upload ke Cloudflare R2
 */
export async function processGenerateVideoJob(params: {
  renderJobId: string;
  userId: string;
  projectId: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { renderJobId, userId, projectId } = params;

  const workDir = path.join(
    workerEnv.tempDir,
    `video-${projectId}-${Date.now()}`
  );
  fs.mkdirSync(workDir, { recursive: true });

  try {
    await updateRenderJob(renderJobId, {
      status: "processing",
      progress_pct: 8,
      current_step: "Memuat brief video, Identitas Brand GSM, dan klip mentah...",
      started_at: new Date().toISOString(),
    });

    await supabase
      .from("projects")
      .update({ status: "analyzing", error_message: null })
      .eq("id", projectId);

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .eq("user_id", userId)
      .single();

    if (projErr || !project) {
      throw new Error("Proyek video tidak ditemukan");
    }

    const brief = VideoBriefSchema.parse(project.brief);

    let brandName = project.title;
    let brandTokens: BrandDesignTokens | null = null;
    let logoUrl: string | null = null;
    let logoR2Key: string | null = null;

    if (project.brand_kit_id) {
      const { data: kit } = await supabase
        .from("brand_kits")
        .select("*")
        .eq("id", project.brand_kit_id)
        .single();
      if (kit) {
        brandName = kit.name;
        const parsedTokens = BrandDesignTokensSchema.safeParse(
          kit.design_tokens
        );
        if (parsedTokens.success) {
          brandTokens = parsedTokens.data;
        }
        if (kit.logo_r2_key) {
          logoR2Key = kit.logo_r2_key;
          logoUrl = workerEnv.r2PublicBaseUrl
            ? `${workerEnv.r2PublicBaseUrl}/${kit.logo_r2_key}`
            : `/api/media/${kit.logo_r2_key}`;
        }
      }
    }

    const { data: allAssets } = await supabase
      .from("media_assets")
      .select("*")
      .eq("project_id", projectId)
      .in("role", ["raw_input", "reference"])
      .order("created_at", { ascending: true });

    const rawVideos = (allAssets || []).filter(
      (a) =>
        a.role === "raw_input" &&
        String(a.mime_type || "").startsWith("video/")
    );
    const refAssets = (allAssets || []).filter((a) => a.role === "reference");

    if (rawVideos.length === 0) {
      throw new Error(
        "Minimal 1 video mentah (MP4/MOV/WebM) wajib diunggah untuk membuat video otomatis."
      );
    }

    // STEP 1: FFmpeg Pre-Process setiap klip (probe, silence detect, 1080x1920 proxy, keyframes, audio)
    const preparedClips: PreparedClip[] = [];
    const localProxyFiles = new Map<string, string>();
    const clipsToProcess = rawVideos.slice(0, 12);

    for (let i = 0; i < clipsToProcess.length; i++) {
      const asset = clipsToProcess[i];
      const existingMeta = (asset.metadata ?? {}) as Record<string, unknown>;
      const pct = 12 + Math.round(((i + 1) / clipsToProcess.length) * 28);

      const ext = path.extname(asset.file_name || ".mp4") || ".mp4";
      const rawLocal = path.join(workDir, `raw-${i + 1}${ext}`);
      const proxyLocal = path.join(workDir, `proxy-${i + 1}.mp4`);

      const cachedProxyKey =
        typeof existingMeta.proxyR2Key === "string" ? existingMeta.proxyR2Key : null;
      const cachedProxyUrl =
        typeof existingMeta.proxyUrl === "string" ? existingMeta.proxyUrl : null;
      const cachedAnalysisParsed = ClipAnalysisSchema.safeParse(
        existingMeta.clipAnalysis
      );
      const cachedNonSilent = Array.isArray(existingMeta.nonSilentSegments)
        ? (existingMeta.nonSilentSegments as Array<{
            startSec: number;
            endSec: number;
          }>)
        : null;

      let cappedDuration =
        typeof asset.duration_sec === "number" && asset.duration_sec > 0
          ? asset.duration_sec
          : 0;
      let hasAudio =
        typeof existingMeta.hasAudio === "boolean" ? existingMeta.hasAudio : true;
      let proxyR2Key = cachedProxyKey || "";
      let proxyUrl = cachedProxyUrl || "";
      let nonSilent: Array<{ startSec: number; endSec: number }> =
        cachedNonSilent || [];

      if (cachedProxyKey && cachedProxyUrl && cappedDuration > 0) {
        await updateRenderJob(renderJobId, {
          progress_pct: pct,
          current_step: `Menggunakan ulang proxy 1080×1920 tersimpan untuk klip ${i + 1}/${clipsToProcess.length}...`,
        });
        const cachedBuf = await downloadFromR2(cachedProxyKey);
        fs.writeFileSync(proxyLocal, cachedBuf);
        if (!cachedNonSilent) {
          nonSilent = await detectNonSilentSegments(
            proxyLocal,
            cappedDuration,
            hasAudio
          );
        }
      } else {
        await updateRenderJob(renderJobId, {
          progress_pct: pct,
          current_step: `FFmpeg mengoptimasi klip ${i + 1}/${clipsToProcess.length} (${asset.file_name || "video"}) ke 1080×1920 30fps...`,
        });

        const rawBuf = await downloadFromR2(asset.r2_key);
        fs.writeFileSync(rawLocal, rawBuf);

        const probe = await probeVideo(rawLocal);
        hasAudio = probe.hasAudio;
        nonSilent = await detectNonSilentSegments(
          rawLocal,
          probe.durationSec,
          probe.hasAudio
        );

        // Batasi durasi proxy per klip maks 90 detik agar efisien
        cappedDuration = Math.min(probe.durationSec, 90);
        await transcodeToRemotionProxy({
          inputPath: rawLocal,
          outputPath: proxyLocal,
          hasAudio: probe.hasAudio,
          maxDurationSec: cappedDuration,
        });

        const proxyBuf = fs.readFileSync(proxyLocal);
        const uploadedProxy = await uploadToR2(
          `proxies/${userId}/${projectId}/clip-${i + 1}-${Date.now()}.mp4`,
          proxyBuf,
          "video/mp4"
        );
        proxyR2Key = uploadedProxy.r2Key;
        proxyUrl = uploadedProxy.publicUrl;

        await supabase
          .from("media_assets")
          .update({
            duration_sec: cappedDuration,
            metadata: {
              ...existingMeta,
              proxyR2Key,
              proxyUrl,
              originalWidth: probe.width,
              originalHeight: probe.height,
              hasAudio: probe.hasAudio,
              nonSilentSegments: nonSilent,
            },
          })
          .eq("id", asset.id);
      }

      localProxyFiles.set(asset.id, proxyLocal);

      // STEP 2: Gemini 3.7 Flash analisis visual + audio ASR (pakai cache jika sudah ada!)
      let analysis: z.infer<typeof ClipAnalysisSchema>;
      if (cachedAnalysisParsed.success) {
        analysis = cachedAnalysisParsed.data;
      } else {
        const kfDir = path.join(workDir, `kf-${i + 1}`);
        const keyframes = await extractKeyframes({
          inputPath: proxyLocal,
          outputDir: kfDir,
          durationSec: cappedDuration,
          maxFrames: 4,
        });

        const audioSourcePath = fs.existsSync(rawLocal) ? rawLocal : proxyLocal;
        const asrAudioPath = path.join(workDir, `asr-${i + 1}.mp3`);
        const hasExtractedAudio =
          hasAudio && nonSilent.length > 0
            ? await extractAudioForAsr({
                inputPath: audioSourcePath,
                outputPath: asrAudioPath,
                maxDurationSec: Math.min(60, cappedDuration),
              })
            : false;

        const visionParts: Array<
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string } }
          | { type: "input_audio"; input_audio: { data: string; format: "mp3" | "wav" } }
        > = [
          {
            type: "text",
            text: `Analisis klip video "${asset.file_name || `Klip ${i + 1}`}" (durasi ${cappedDuration} detik, bahasa target: ${brief.outputLanguage === "id" ? "Indonesia" : "English"}).
Interval suara aktif dari FFmpeg: ${JSON.stringify(nonSilent)}.
Tugas:
1. Tentukan clipRole: "talking_head" (orang bicara ke kamera), "product_hero" (fokus produk), "b_roll" (aksi/suasana pendukung), atau "closing".
2. Ringkas aksi visual ke "visualSummary".
3. Jika ada audio ucapan manusia yang jelas, set "hasSpeech": true dan transkripsikan ke "speechSegments" [{ startSec, endSec, text }] dalam frasa pendek 3–7 kata yang akurat. Jika hanya musik/suara ambient/bising tanpa ucapan, set "hasSpeech": false dan "speechSegments": [].`,
          },
        ];

        for (const kf of keyframes) {
          const img = await prepareImageForVision(fs.readFileSync(kf.filePath));
          visionParts.push(
            { type: "text", text: `Keyframe detik ${kf.timestampSec}s:` },
            { type: "image_url", image_url: { url: img.dataUri } }
          );
        }

        try {
          const partsWithAudio = hasExtractedAudio
            ? [
                ...visionParts,
                {
                  type: "input_audio" as const,
                  input_audio: {
                    data: fs.readFileSync(asrAudioPath).toString("base64"),
                    format: "mp3" as const,
                  },
                },
              ]
            : visionParts;

          analysis = await callOpenRouterJson({
            model: workerEnv.models.vision,
            systemPrompt: `Anda adalah Senior Video Editor & Transcriber untuk Reels & TikTok.
Kembalikan HANYA JSON valid:
{ "clipRole": "talking_head"|"b_roll"|"product_hero"|"closing", "visualSummary": "...", "hasSpeech": boolean, "speechSegments": [{ "startSec": 0.2, "endSec": 2.4, "text": "..." }] }`,
            userContent: partsWithAudio,
            schema: ClipAnalysisSchema,
            temperature: 0.2,
            maxTokens: 1600,
            reasoningEffort: "minimal",
            context: {
              userId,
              projectId,
              renderJobId,
              taskName: `video_clip_analysis_${i + 1}`,
            },
          });
        } catch (audioErr) {
          // Fallback aman ke keyframes-only jika provider menolak input_audio
          console.warn(
            `[video] Fallback keyframes-only untuk klip ${i + 1}:`,
            audioErr instanceof Error ? audioErr.message : audioErr
          );
          analysis = await callOpenRouterJson({
            model: workerEnv.models.vision,
            systemPrompt: `Anda adalah Senior Video Editor untuk Reels & TikTok.
Kembalikan HANYA JSON valid:
{ "clipRole": "talking_head"|"b_roll"|"product_hero"|"closing", "visualSummary": "...", "hasSpeech": false, "speechSegments": [] }`,
            userContent: visionParts,
            schema: ClipAnalysisSchema,
            temperature: 0.2,
            maxTokens: 1200,
            reasoningEffort: "minimal",
            context: {
              userId,
              projectId,
              renderJobId,
              taskName: `video_clip_vision_fallback_${i + 1}`,
            },
          });
        }

        // Simpan hasil analisis klip ke metadata agar retry tidak mengulang biaya AI!
        await supabase
          .from("media_assets")
          .update({
            metadata: {
              ...existingMeta,
              proxyR2Key,
              proxyUrl,
              hasAudio,
              nonSilentSegments: nonSilent,
              clipAnalysis: analysis,
            },
          })
          .eq("id", asset.id);
      }

      preparedClips.push({
        assetId: asset.id,
        fileName: asset.file_name || `Klip ${i + 1}`,
        proxyLocalPath: proxyLocal,
        proxyUrl,
        durationSec: cappedDuration,
        hasAudio,
        nonSilentSegments: nonSilent,
        analysis,
      });
    }

    // Analisis opsional video referensi (keyframes saja)
    let referencePacingNotes = "";
    if (refAssets.length > 0) {
      try {
        await updateRenderJob(renderJobId, {
          progress_pct: 52,
          current_step: "Gemini Vision mempelajari ritme video referensi...",
        });
        const refParts: Array<
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string } }
        > = [
          {
            type: "text",
            text: "Ringkas ritme potongan, gaya hook, dan nuansa visual dari referensi ini dalam 2–3 kalimat padat.",
          },
        ];

        for (let rIdx = 0; rIdx < Math.min(2, refAssets.length); rIdx++) {
          const ref = refAssets[rIdx];
          const refBuf = await downloadFromR2(ref.r2_key);
          if (String(ref.mime_type || "").startsWith("video/")) {
            const refPath = path.join(workDir, `ref-${rIdx + 1}.mp4`);
            fs.writeFileSync(refPath, refBuf);
            const rProbe = await probeVideo(refPath);
            const rFrames = await extractKeyframes({
              inputPath: refPath,
              outputDir: path.join(workDir, `ref-kf-${rIdx + 1}`),
              durationSec: Math.min(30, rProbe.durationSec),
              maxFrames: 3,
            });
            for (const f of rFrames) {
              const img = await prepareImageForVision(fs.readFileSync(f.filePath));
              refParts.push({ type: "image_url", image_url: { url: img.dataUri } });
            }
          } else if (String(ref.mime_type || "").startsWith("image/")) {
            const img = await prepareImageForVision(refBuf);
            refParts.push({ type: "image_url", image_url: { url: img.dataUri } });
          }
        }

        if (refParts.length > 1) {
          const refRes = await callOpenRouterJson({
            model: workerEnv.models.vision,
            systemPrompt:
              'Kembalikan HANYA JSON: { "pacingNotes": "..." }',
            userContent: refParts,
            schema: ReferencePacingSchema,
            temperature: 0.3,
            context: {
              userId,
              projectId,
              renderJobId,
              taskName: "video_reference_pacing",
            },
          });
          referencePacingNotes = refRes.pacingNotes;
        }
      } catch {
        // Referensi bersifat opsional
      }
    }

    // STEP 3: Gemini 4 Hydrogen menyusun EDL Timeline (VideoBlueprint)
    await updateRenderJob(renderJobId, {
      progress_pct: 62,
      current_step:
        "AI Video Director (Gemini 4 Hydrogen) menyusun timeline potong, hook, subtitle, & caption...",
    });

    const langInstruction =
      brief.outputLanguage === "id"
        ? "Gunakan Bahasa Indonesia yang SANGAT natural, tajam, singkat, dan luwes khas kreator Reels/TikTok Indonesia."
        : "Use crisp, punchy natural English tailored for Reels & TikTok.";

    const brandInstruction = brandTokens
      ? `Brand Kit GSM user sudah tersimpan di sistem (toneOfVoice: "${brandTokens.toneOfVoice}", ctaStyle: "${brandTokens.ctaStyle}", visualStyle: "${brandTokens.visualStyle}"). Kamu TIDAK perlu mengembalikan field "designTokens" — fokus saja menyusun naskah & EDL yang sesuai tone brand.`
      : `User belum punya Brand Kit. Sertakan field "designTokens" yang estetik sesuai brief. Pilih font dari: ${APPROVED_GOOGLE_FONTS.join(", ")}. Contoh: ${JSON.stringify(DEFAULT_BRAND_TOKENS)}`;

    const clipCatalogText = preparedClips
      .map(
        (c, idx) =>
          `KLIP #${idx + 1}:
- sourceAssetId: "${c.assetId}"
- fileName: "${c.fileName}"
- durationSec: ${c.durationSec}
- clipRole: "${c.analysis.clipRole}"
- hasSpeech: ${c.analysis.hasSpeech}
- activeAudioIntervals: ${JSON.stringify(c.nonSilentSegments)}
- visualSummary: ${c.analysis.visualSummary}
- speechTranscript: ${JSON.stringify(c.analysis.speechSegments)}`
      )
      .join("\n\n");

    const directorPlan = await callOpenRouterJson({
      model: workerEnv.models.director,
      systemPrompt: `Anda adalah Senior Short-Form Video Director & Editor (TikTok / Instagram Reels) untuk platform Kivo.
Tugas Anda: menyusun Edit Decision List (EDL) JSON yang cepat, engaging, dan bebas jeda kosong berdasarkan klip-klip yang sudah dianalisis FFmpeg & Vision AI.

ATURAN KETAT:
1. ${langInstruction}
2. Di "clips", HANYA boleh menggunakan "sourceAssetId" yang PERSIS ada di KATALOG KLIP!
3. Setiap klip WAJIB memiliki 0 <= trimStartSec < trimEndSec <= durationSec klip tersebut (durasi segmen minimal 1.2 detik).
4. Potong bagian diam (dead air) dengan memilih interval dari activeAudioIntervals untuk talking_head! Untuk b_roll/product_hero set "muted": true dan gunakan "zoomEffect": "slow_zoom_in" atau "slow_zoom_out" agar dinamis.
5. Total durasi semua klip diusahakan mendekati target ${brief.targetDurationSec} detik (atau gunakan durasi maksimal yang tersedia secara proporsional).
6. Susun "captions" (subtitle layar) dengan startSec & endSec mengikuti TIMELINE GLOBAL video (0 detik sampai total durasi):
   - Jika klip punya speechTranscript, gunakan kalimat transkrip yang sudah dirapikan!
   - Jika semua/sebagian klip adalah b_roll tanpa suara, tulis kalimat storytelling/edukasi singkat 3–7 kata per caption yang pas dengan visual tiap klip!
   - Pilih 1–2 kata kunci penting di setiap caption ke "highlightWord".
7. "hookOverlay" WAJIB berupa OBJEK dengan field "eyebrow", "headline" (wajib, maks 7 kata menohok), "subheadline", dan "durationSec" (angka 2.0–4.5).
8. "ctaOverlay" WAJIB berupa OBJEK dengan field "headline", "buttonLabel", dan "durationSec" (angka 2.0–4.0).
9. ${brandInstruction}
10. Tulis "caption" (deskripsi postingan IG/TikTok) + 5–10 "hashtags" (masing-masing diawali "#").
11. Kembalikan HANYA JSON valid dengan NAMA FIELD PERSIS seperti struktur ini:
{
  "conceptTitle": "Judul konsep singkat",
  "hookOverlay": {
    "eyebrow": "TIPS SINGKAT",
    "headline": "Headline hook maks 7 kata",
    "subheadline": "Subjudul singkat opsional",
    "durationSec": 3.2
  },
  "ctaOverlay": {
    "headline": "Siap coba di rumah?",
    "buttonLabel": "Cek Link di Bio",
    "durationSec": 2.6
  },
  "clips": [
    {
      "sourceAssetId": "<EXACT UUID dari KATALOG KLIP>",
      "clipRole": "talking_head" | "b_roll" | "product_hero" | "closing",
      "trimStartSec": 0,
      "trimEndSec": 4.5,
      "muted": false,
      "zoomEffect": "none" | "slow_zoom_in" | "slow_zoom_out",
      "overlayBadge": "Step 1"
    }
  ],
  "captions": [
    {
      "startSec": 0.2,
      "endSec": 2.6,
      "text": "Kalimat subtitle pendek 3-7 kata",
      "highlightWord": "subtitle"
    }
  ],
  "caption": "Caption postingan Instagram Reels / TikTok yang menarik...",
  "hashtags": ["#kickbrite", "#cucisepatu"]${brandTokens ? "" : ',\n  "designTokens": { "palette": {...}, "typography": {...}, ... }'}
}`,
      userContent: `JUDUL PROYEK: ${project.title}
NAMA BRAND: ${brandName}
BRIEF KONTEN: ${brief.topic}
TUJUAN: ${brief.goal} | PACING: ${brief.pacing} | TARGET DURASI: ${brief.targetDurationSec} detik
TARGET AUDIENS: ${brief.targetAudience}
CTA YANG DIMINTA: ${brief.ctaText || "Sesuaikan dengan karakter brand"}
CATATAN TAMBAHAN: ${brief.additionalNotes || "-"}
${referencePacingNotes ? `RITME REFERENSI: ${referencePacingNotes}` : ""}

KATALOG KLIP TERSEDIA:
${clipCatalogText}`,
      schema: VideoDirectorPlanSchema,
      temperature: 0.4,
      maxTokens: 4500,
      reasoningEffort: "low",
      context: {
        userId,
        projectId,
        renderJobId,
        taskName: "video_director_edl",
      },
    });

    // Petakan & validasi ulang setiap klip agar 100% aman untuk Remotion
    const clipById = new Map(preparedClips.map((c) => [c.assetId, c]));
    const fallbackClip = preparedClips[0];

    const resolvedClips = directorPlan.clips
      .map((c, idx) => {
        const meta = clipById.get(c.sourceAssetId) || fallbackClip;
        const maxDur = meta.durationSec;
        const start = Math.min(
          Math.max(0, c.trimStartSec),
          Math.max(0, maxDur - 0.6)
        );
        const end = Math.min(maxDur, Math.max(start + 0.6, c.trimEndSec));
        return {
          id: `seg-${idx + 1}`,
          sourceAssetId: meta.assetId,
          proxyUrl: meta.proxyUrl,
          clipRole: c.clipRole,
          trimStartSec: Number(start.toFixed(2)),
          trimEndSec: Number(end.toFixed(2)),
          muted: c.muted || !meta.hasAudio,
          volume: 1,
          zoomEffect: c.zoomEffect,
          overlayBadge: c.overlayBadge || "",
        };
      })
      .filter((c) => c.trimEndSec > c.trimStartSec);

    const hasTalkingHeadSpeech = preparedClips.some(
      (c) => c.analysis.clipRole === "talking_head" && c.analysis.hasSpeech
    );
    const shouldUseTts =
      brief.voiceoverMode === "always_tts" ||
      (brief.voiceoverMode === "auto" && !hasTalkingHeadSpeech);

    let blueprint: VideoBlueprint = sanitizeVideoBlueprint(
      VideoBlueprintSchema.parse({
        version: 1,
        conceptTitle: directorPlan.conceptTitle,
        brandName,
        logoUrl,
        fps: 30,
        width: 1080,
        height: 1920,
        subtitleStyle: brief.subtitleStyle,
        transitionStyle: brief.transitionStyle,
        transitionDurationSec: brief.transitionStyle === "none" ? 0 : 0.35,
        designTokens:
          brandTokens ?? directorPlan.designTokens ?? DEFAULT_BRAND_TOKENS,
        hookOverlay: directorPlan.hookOverlay,
        ctaOverlay: directorPlan.ctaOverlay,
        clips:
          resolvedClips.length > 0
            ? resolvedClips
            : [
                {
                  id: "seg-1",
                  sourceAssetId: fallbackClip.assetId,
                  proxyUrl: fallbackClip.proxyUrl,
                  clipRole: fallbackClip.analysis.clipRole,
                  trimStartSec: 0,
                  trimEndSec: Math.min(fallbackClip.durationSec, 15),
                  muted: !fallbackClip.hasAudio,
                  volume: 1,
                  zoomEffect: "slow_zoom_in",
                  overlayBadge: "",
                },
              ],
        captions: directorPlan.captions.map((cap, idx) => ({
          id: `cap-${idx + 1}`,
          startSec: cap.startSec,
          endSec: cap.endSec,
          text: cap.text,
          highlightWord: cap.highlightWord || "",
        })),
        voiceover: {
          enabled: shouldUseTts,
          mode: brief.voiceoverMode,
          voice: brief.ttsVoice,
          speed: brief.ttsSpeed,
          audioUrl: null,
          audioR2Key: null,
          volume: 1,
          bgOriginalVolume: 0.1,
        },
        audioMix: {
          bgmPreset: brief.bgmPreset,
          bgmCustomUrl: brief.bgmCustomUrl ?? null,
          bgmCustomR2Key: brief.bgmCustomR2Key ?? null,
          bgmVolume: 0.24,
          sfxEnabled: brief.sfxEnabled,
          sfxVolume: 0.42,
          audioAssetBaseUrl: "/api/audio",
        },
        caption: directorPlan.caption,
        hashtags: directorPlan.hashtags,
      })
    );

    // STEP 3.5: AI Voiceover TTS (Edge Neural TTS $0) + Auto-Sync Timing Subtitle
    let localVoiceoverPath: string | null = null;
    if (shouldUseTts && blueprint.captions.length > 0) {
      await updateRenderJob(renderJobId, {
        progress_pct: 68,
        current_step:
          "Menyintesis suara AI Voiceover (Edge Neural TTS) & menyinkronkan timing subtitle...",
      });
      try {
        const ttsResult = await buildSyncedVoiceoverTrack({
          captions: blueprint.captions,
          totalVideoDurationSec: computeVideoDurationSec(blueprint),
          ctaDurationSec: blueprint.ctaOverlay.durationSec,
          voice: brief.ttsVoice,
          speed: brief.ttsSpeed,
          workDir,
        });
        if (ttsResult) {
          localVoiceoverPath = ttsResult.voiceoverLocalPath;
          const voBuf = fs.readFileSync(ttsResult.voiceoverLocalPath);
          const voKey = `outputs/${userId}/${projectId}/voiceover-${Date.now()}.mp3`;
          const uploadedVo = await uploadToR2(voKey, voBuf, "audio/mpeg");

          blueprint = sanitizeVideoBlueprint({
            ...blueprint,
            captions: ttsResult.syncedCaptions,
            voiceover: {
              enabled: true,
              mode: brief.voiceoverMode,
              voice: brief.ttsVoice,
              speed: brief.ttsSpeed,
              audioUrl: uploadedVo.publicUrl,
              audioR2Key: uploadedVo.r2Key,
              volume: 1,
              bgOriginalVolume: 0.1,
            },
          });
        }
      } catch (ttsErr) {
        console.warn(
          "[video] TTS gagal, lanjut render tanpa voiceover:",
          ttsErr instanceof Error ? ttsErr.message : ttsErr
        );
      }
    }

    // Simpan blueprint dulu ke DB agar Live Remotion <Player> langsung punya data
    await supabase
      .from("projects")
      .update({
        blueprint_json: blueprint,
        caption: blueprint.caption,
        hashtags: blueprint.hashtags,
        status: "rendering",
      })
      .eq("id", projectId);

    // STEP 4: Render MP4 Final 1080x1920 menggunakan Remotion
    await updateRenderJob(renderJobId, {
      progress_pct: 74,
      current_step: "Remotion merender video 1080×1920 (9:16) dengan subtitle & motion GSM...",
    });

    const finalMp4Path = path.join(workDir, "final-video.mp4");
    let localLogoPath: string | null = null;
    if (logoR2Key) {
      try {
        const logoBuf = await downloadFromR2(logoR2Key);
        const logoExt = path.extname(logoR2Key).toLowerCase() || ".png";
        localLogoPath = path.join(workDir, `brand-logo${logoExt}`);
        fs.writeFileSync(localLogoPath, logoBuf);
      } catch (logoErr) {
        console.warn(
          "[video] Gagal unduh logo R2 lokal, fallback ke nama brand:",
          logoErr instanceof Error ? logoErr.message : logoErr
        );
      }
    }

    let localCustomBgmPath: string | null = null;
    if (blueprint.audioMix?.bgmPreset === "custom") {
      const bgmKey =
        blueprint.audioMix.bgmCustomR2Key ||
        extractR2KeyFromUrl(blueprint.audioMix.bgmCustomUrl);
      if (bgmKey) {
        try {
          const bgmBuf = await downloadFromR2(bgmKey);
          const bgmExt = path.extname(bgmKey).toLowerCase() || ".mp3";
          localCustomBgmPath = path.join(workDir, `custom-bgm${bgmExt}`);
          fs.writeFileSync(localCustomBgmPath, bgmBuf);
        } catch (bgmErr) {
          console.warn(
            "[video] Gagal unduh BGM kustom dari R2:",
            bgmErr instanceof Error ? bgmErr.message : bgmErr
          );
        }
      }
    }

    let lastReportedPct = 74;

    if (await isRenderJobCancelled(renderJobId)) {
      console.log(`[video-gen] Job ${renderJobId} dibatalkan sebelum render.`);
      return;
    }

    try {
      await renderVideoWithRemotion({
        blueprint,
        outputPath: finalMp4Path,
        localProxyFiles,
        localLogoPath,
        localVoiceoverPath,
        localCustomBgmPath,
        shouldCancel: () => isRenderJobCancelled(renderJobId),
        onProgress: (p) => {
          const mappedPct = 74 + Math.round(p * 20);
          if (mappedPct >= lastReportedPct + 4) {
            lastReportedPct = mappedPct;
            void updateRenderJob(renderJobId, {
              progress_pct: Math.min(94, mappedPct),
              current_step: `Remotion merender frame video (${Math.round(p * 100)}%)...`,
            });
          }
        },
      });
    } catch (renderErr) {
      if (await isRenderJobCancelled(renderJobId)) {
        console.log(`[video-gen] Render ${renderJobId} dihentikan karena dibatalkan user.`);
        return;
      }
      throw renderErr;
    }

    if (await isRenderJobCancelled(renderJobId)) {
      return;
    }

    // STEP 5: Upload MP4 Final & Thumbnail ke R2
    await updateRenderJob(renderJobId, {
      progress_pct: 96,
      current_step: "Mengunggah video MP4 final & cover ke Cloudflare R2...",
    });

    const thumbPath = path.join(workDir, "thumb.jpg");
    const hasThumb = await extractThumbnailFrame({
      inputPath: finalMp4Path,
      outputPath: thumbPath,
      timestampSec: Math.min(1.0, computeVideoDurationSec(blueprint) * 0.2),
    });

    const mp4Buf = fs.readFileSync(finalMp4Path);
    const mp4Key = `outputs/${userId}/${projectId}/video-${Date.now()}.mp4`;
    const uploadedMp4 = await uploadToR2(mp4Key, mp4Buf, "video/mp4");

    let thumbUrl: string | null = null;
    if (hasThumb) {
      const thumbBuf = fs.readFileSync(thumbPath);
      const thumbKey = `outputs/${userId}/${projectId}/thumb-${Date.now()}.jpg`;
      const uploadedThumb = await uploadToR2(thumbKey, thumbBuf, "image/jpeg");
      thumbUrl = uploadedThumb.publicUrl;
    }

    await supabase
      .from("media_assets")
      .delete()
      .eq("project_id", projectId)
      .eq("role", "output_video");

    await supabase.from("media_assets").insert({
      user_id: userId,
      project_id: projectId,
      role: "output_video",
      r2_key: uploadedMp4.r2Key,
      public_url: uploadedMp4.publicUrl,
      file_name: `${project.title.slice(0, 60)}.mp4`,
      mime_type: "video/mp4",
      size_bytes: mp4Buf.length,
      duration_sec: computeVideoDurationSec(blueprint),
    });

    await supabase
      .from("projects")
      .update({
        status: "ready",
        canva_thumbnail_url: thumbUrl,
        error_message: null,
      })
      .eq("id", projectId);

    await updateRenderJob(renderJobId, {
      status: "completed",
      progress_pct: 100,
      current_step: "Video 1080×1920 siap diputar, diedit, & diunduh!",
      finished_at: new Date().toISOString(),
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Re-render MP4 final dari blueprint_json yang sudah diedit user di Live Player ($0 biaya AI!).
 */
const VideoAiRevisionSchema = z.object({
  summary: z.string().min(2).max(500),
  subtitleStyle: z
    .enum(["bold_pill", "kinetic_pop", "minimal_editorial"])
    .optional(),
  transitionStyle: z
    .enum(["auto_mix", "fade", "slide", "wipe", "flip", "none"])
    .optional(),
  bgmPreset: z
    .enum([
      "none",
      "lofi_chill",
      "upbeat_pop",
      "energetic_tiktok",
      "warm_acoustic",
    ])
    .optional(),
  hookOverlay: z
    .object({
      eyebrow: z.string().max(60).optional(),
      headline: z.string().min(1).max(120),
      subheadline: z.string().max(160).optional(),
      durationSec: z.number().min(1.5).max(8).optional(),
    })
    .optional(),
  ctaOverlay: z
    .object({
      headline: z.string().max(100).optional(),
      buttonLabel: z.string().min(1).max(60),
      durationSec: z.number().min(1.5).max(6).optional(),
    })
    .optional(),
  clips: z
    .array(
      z.object({
        sourceAssetId: z.string().min(1),
        clipRole: z
          .enum(["talking_head", "b_roll", "product_hero", "closing"])
          .optional(),
        trimStartSec: z.number().min(0),
        trimEndSec: z.number().positive(),
        muted: z.boolean().optional(),
        zoomEffect: z
          .enum(["none", "slow_zoom_in", "slow_zoom_out"])
          .optional(),
        overlayBadge: z.string().max(48).optional(),
      })
    )
    .min(1)
    .max(24)
    .optional(),
  captions: z
    .array(
      z.object({
        startSec: z.number().min(0),
        endSec: z.number().positive(),
        text: z.string().min(1).max(160),
        highlightWord: z.string().max(60).optional(),
      })
    )
    .max(120)
    .optional(),
  caption: z.string().min(5).max(2200).optional(),
  hashtags: z.array(z.string().min(2).max(60)).max(20).optional(),
});

export async function processRerenderVideoJob(params: {
  renderJobId: string;
  userId: string;
  projectId: string;
  editPrompt?: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { renderJobId, userId, projectId, editPrompt } = params;

  const workDir = path.join(
    workerEnv.tempDir,
    `video-rerender-${projectId}-${Date.now()}`
  );
  fs.mkdirSync(workDir, { recursive: true });

  try {
    await updateRenderJob(renderJobId, {
      status: "processing",
      progress_pct: 12,
      current_step: editPrompt
        ? "AI Video Director sedang merevisi timeline sesuai prompt kamu..."
        : "Memuat perubahan timeline video ($0 biaya AI)...",
      started_at: new Date().toISOString(),
    });

    await supabase
      .from("projects")
      .update({ status: "rendering", error_message: null })
      .eq("id", projectId);

    const { data: project, error } = await supabase
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .eq("user_id", userId)
      .single();

    if (error || !project || !project.blueprint_json) {
      throw new Error("Blueprint video proyek tidak ditemukan");
    }

    let blueprint = sanitizeVideoBlueprint(
      VideoBlueprintSchema.parse(project.blueprint_json)
    );

    // Jika ada prompt revisi AI dari studio, minta Gemini 4 Hydrogen merevisi EDL secara presisi!
    let aiRevisionSummary: string | null = null;
    if (editPrompt && editPrompt.trim().length > 0) {
      const cleanPrompt = editPrompt.trim();
      const proxyByAssetId = new Map<string, string>();
      const roleByAssetId = new Map<
        string,
        "talking_head" | "b_roll" | "product_hero" | "closing"
      >();
      for (const c of blueprint.clips) {
        if (!proxyByAssetId.has(c.sourceAssetId)) {
          proxyByAssetId.set(c.sourceAssetId, c.proxyUrl);
          roleByAssetId.set(c.sourceAssetId, c.clipRole);
        }
      }

      try {
        const revision = await callOpenRouterJson({
          model: workerEnv.models.director,
          systemPrompt: `Anda adalah Senior Short-Form Video Editor untuk Kivo (Reels/TikTok).
User ingin merevisi video yang sudah ada berdasarkan INSTRUKSI REVISI berikut.
Ubah HANYA bagian blueprint yang relevan dengan instruksi user (jangan merusak hal lain yang sudah bagus).

ATURAN KERAS:
1. Jika mengubah "clips", WAJIB hanya memakai "sourceAssetId" yang PERSIS ada di daftar clips saat ini, dan pastikan 0 <= trimStartSec < trimEndSec (durasi tiap klip minimal 1.2 detik).
2. Jika mengubah "captions" (subtitle), pastikan startSec & endSec berurutan sesuai durasi total video terbaru dan setiap kalimat singkat 3-8 kata dengan 1 kata sorotan di "highlightWord".
3. Boleh mengubah "hookOverlay", "ctaOverlay", "subtitleStyle" ("bold_pill" | "kinetic_pop" | "minimal_editorial"), "transitionStyle" ("auto_mix" | "fade" | "slide" | "wipe" | "flip" | "none"), "bgmPreset" ("none" | "lofi_chill" | "upbeat_pop" | "energetic_tiktok" | "warm_acoustic"), "caption", atau "hashtags" jika diminta user.
4. Kembalikan HANYA JSON valid dengan field "summary" (penjelasan singkat bahasa Indonesia apa yang baru direvisi) plus field-field yang diubah.`,
          userContent: `INSTRUKSI REVISI USER:
"${cleanPrompt}"

BLUEPRINT VIDEO SAAT INI:
${JSON.stringify({
  conceptTitle: blueprint.conceptTitle,
  subtitleStyle: blueprint.subtitleStyle,
  transitionStyle: blueprint.transitionStyle,
  bgmPreset: blueprint.audioMix?.bgmPreset,
  hookOverlay: blueprint.hookOverlay,
  ctaOverlay: blueprint.ctaOverlay,
  clips: blueprint.clips.map((c) => ({
    sourceAssetId: c.sourceAssetId,
    clipRole: c.clipRole,
    trimStartSec: c.trimStartSec,
    trimEndSec: c.trimEndSec,
    muted: c.muted,
    zoomEffect: c.zoomEffect,
    overlayBadge: c.overlayBadge,
  })),
  captions: blueprint.captions.map((cap) => ({
    startSec: cap.startSec,
    endSec: cap.endSec,
    text: cap.text,
    highlightWord: cap.highlightWord,
  })),
  caption: blueprint.caption,
  hashtags: blueprint.hashtags,
})}`,
          schema: VideoAiRevisionSchema,
          temperature: 0.35,
          maxTokens: 3800,
          reasoningEffort: "low",
          context: {
            userId,
            projectId,
            renderJobId,
            taskName: "video_ai_revision",
          },
        });

        const nextClips =
          revision.clips && revision.clips.length > 0
            ? revision.clips
                .filter((rc) => proxyByAssetId.has(rc.sourceAssetId))
                .map((rc, i) => ({
                  id: `clip-rev-${Date.now()}-${i + 1}`,
                  sourceAssetId: rc.sourceAssetId,
                  proxyUrl: proxyByAssetId.get(rc.sourceAssetId)!,
                  clipRole:
                    rc.clipRole ??
                    roleByAssetId.get(rc.sourceAssetId) ??
                    "b_roll",
                  trimStartSec: rc.trimStartSec,
                  trimEndSec: rc.trimEndSec,
                  muted: rc.muted ?? false,
                  volume: 1,
                  zoomEffect: rc.zoomEffect ?? "slow_zoom_in",
                  overlayBadge: rc.overlayBadge ?? "",
                }))
            : blueprint.clips;

        const nextCaptions =
          revision.captions && revision.captions.length > 0
            ? revision.captions.map((cap, i) => ({
                id: `cap-rev-${Date.now()}-${i + 1}`,
                startSec: cap.startSec,
                endSec: cap.endSec,
                text: cap.text,
                highlightWord: cap.highlightWord ?? "",
              }))
            : blueprint.captions;

        aiRevisionSummary = revision.summary;
        const prevRevisions = blueprint.videoRevisions || [];

        blueprint = sanitizeVideoBlueprint({
          ...blueprint,
          ...(revision.subtitleStyle ? { subtitleStyle: revision.subtitleStyle } : {}),
          ...(revision.transitionStyle
            ? {
                transitionStyle: revision.transitionStyle,
                transitionDurationSec:
                  revision.transitionStyle === "none" ? 0 : 0.35,
              }
            : {}),
          ...(revision.bgmPreset
            ? {
                audioMix: {
                  ...(blueprint.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                  bgmPreset: revision.bgmPreset,
                },
              }
            : {}),
          ...(revision.hookOverlay
            ? {
                hookOverlay: {
                  ...blueprint.hookOverlay,
                  ...revision.hookOverlay,
                },
              }
            : {}),
          ...(revision.ctaOverlay
            ? {
                ctaOverlay: {
                  ...blueprint.ctaOverlay,
                  ...revision.ctaOverlay,
                },
              }
            : {}),
          clips: nextClips.length > 0 ? nextClips : blueprint.clips,
          captions: nextCaptions,
          ...(revision.caption ? { caption: revision.caption } : {}),
          ...(revision.hashtags && revision.hashtags.length > 0
            ? { hashtags: revision.hashtags }
            : {}),
          videoRevisions: [
            ...prevRevisions,
            {
              id: `vrev-${Date.now()}`,
              instruction: cleanPrompt,
              summary: revision.summary,
              status: "completed" as const,
              createdAt: new Date().toISOString(),
            },
          ].slice(-25),
        });

        const hasActualBlueprintChanges = Boolean(
          revision.subtitleStyle ||
            revision.transitionStyle ||
            revision.bgmPreset ||
            revision.hookOverlay ||
            revision.ctaOverlay ||
            (revision.clips && revision.clips.length > 0) ||
            (revision.captions && revision.captions.length > 0) ||
            revision.caption ||
            (revision.hashtags && revision.hashtags.length > 0)
        );

        await supabase
          .from("projects")
          .update({
            blueprint_json: blueprint,
            caption: blueprint.caption,
            hashtags: blueprint.hashtags,
            ...(hasActualBlueprintChanges ? {} : { status: "ready", error_message: null }),
          })
          .eq("id", projectId);

        // Jika AI menyatakan belum ada perubahan yang bisa diterapkan, JANGAN buang waktu render ulang MP4!
        if (!hasActualBlueprintChanges) {
          await updateRenderJob(renderJobId, {
            status: "completed",
            progress_pct: 100,
            current_step: revision.summary,
            finished_at: new Date().toISOString(),
          });
          return;
        }
      } catch (revErr) {
        const msg =
          revErr instanceof Error ? revErr.message : "Revisi AI gagal";
        const prevRevisions = blueprint.videoRevisions || [];
        blueprint = {
          ...blueprint,
          videoRevisions: [
            ...prevRevisions,
            {
              id: `vrev-${Date.now()}`,
              instruction: cleanPrompt,
              summary: msg,
              status: "failed" as const,
              createdAt: new Date().toISOString(),
            },
          ].slice(-25),
        };
        await supabase
          .from("projects")
          .update({
            blueprint_json: blueprint,
            status: "ready",
            error_message: `Revisi AI video belum berhasil: ${msg}`,
          })
          .eq("id", projectId);
        await updateRenderJob(renderJobId, {
          status: "failed",
          progress_pct: 100,
          current_step: "Revisi AI video gagal",
          error_message: msg,
          finished_at: new Date().toISOString(),
        });
        return;
      }
    }

    // Jika TTS Voiceover aktif, selalu regenerasi voiceover.mp3 ($0 gratis) agar editan teks,
    // ganti suara (Wanita/Pria), atau kecepatan langsung sinkron ke audio & subtitle!
    let localVoiceoverPath: string | null = null;
    if (blueprint.voiceover?.enabled && blueprint.captions.length > 0) {
      await updateRenderJob(renderJobId, {
        progress_pct: 22,
        current_step:
          "Menyintesis ulang suara AI Voiceover (Edge Neural TTS) & sinkron subtitle ($0)...",
      });
      try {
        const ttsResult = await buildSyncedVoiceoverTrack({
          captions: blueprint.captions,
          totalVideoDurationSec: computeVideoDurationSec(blueprint),
          ctaDurationSec: blueprint.ctaOverlay.durationSec,
          voice: blueprint.voiceover.voice,
          speed: blueprint.voiceover.speed,
          workDir,
        });
        if (ttsResult) {
          localVoiceoverPath = ttsResult.voiceoverLocalPath;
          const voBuf = fs.readFileSync(ttsResult.voiceoverLocalPath);
          const voKey = `outputs/${userId}/${projectId}/voiceover-${Date.now()}.mp3`;
          const uploadedVo = await uploadToR2(voKey, voBuf, "audio/mpeg");

          blueprint = sanitizeVideoBlueprint({
            ...blueprint,
            captions: ttsResult.syncedCaptions,
            voiceover: {
              ...blueprint.voiceover,
              enabled: true,
              audioUrl: uploadedVo.publicUrl,
              audioR2Key: uploadedVo.r2Key,
            },
          });

          await supabase
            .from("projects")
            .update({ blueprint_json: blueprint })
            .eq("id", projectId);
        }
      } catch (ttsErr) {
        console.warn(
          "[video-rerender] TTS gagal, coba pakai audio lama jika ada:",
          ttsErr instanceof Error ? ttsErr.message : ttsErr
        );
        const existingVoKey =
          blueprint.voiceover.audioR2Key ||
          extractR2KeyFromUrl(blueprint.voiceover.audioUrl);
        if (existingVoKey) {
          try {
            const voBuf = await downloadFromR2(existingVoKey);
            localVoiceoverPath = path.join(workDir, "voiceover-cached.mp3");
            fs.writeFileSync(localVoiceoverPath, voBuf);
          } catch {
            // abaikan
          }
        }
      }
    }

    // Unduh proxy MP4 & logo langsung lewat R2 S3 SDK (100% kebal blokir ISP r2.dev!)
    const localProxyFiles = new Map<string, string>();
    const uniqueClips = new Map<string, string>();
    for (const c of blueprint.clips) {
      if (!uniqueClips.has(c.sourceAssetId)) {
        uniqueClips.set(c.sourceAssetId, c.proxyUrl);
      }
    }

    // Cek metadata media_assets sebagai sumber proxyR2Key yang paling akurat
    const { data: projectAssets } = await supabase
      .from("media_assets")
      .select("id, metadata")
      .eq("project_id", projectId);
    const proxyKeyByAssetId = new Map<string, string>();
    for (const row of projectAssets || []) {
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      if (typeof meta.proxyR2Key === "string" && meta.proxyR2Key) {
        proxyKeyByAssetId.set(row.id, meta.proxyR2Key);
      }
    }

    let idx = 1;
    for (const [assetId, url] of uniqueClips.entries()) {
      const r2Key = proxyKeyByAssetId.get(assetId) || extractR2KeyFromUrl(url);
      if (r2Key) {
        try {
          const buf = await downloadFromR2(r2Key);
          const p = path.join(workDir, `proxy-${idx++}.mp4`);
          fs.writeFileSync(p, buf);
          localProxyFiles.set(assetId, p);
          continue;
        } catch (dlErr) {
          console.warn(
            `[video-rerender] Gagal unduh proxy S3 ${r2Key}:`,
            dlErr instanceof Error ? dlErr.message : dlErr
          );
        }
      }
      if (url.startsWith("http") && !url.includes(".r2.dev")) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            const p = path.join(workDir, `proxy-${idx++}.mp4`);
            fs.writeFileSync(p, buf);
            localProxyFiles.set(assetId, p);
          }
        } catch {
          // Lanjut
        }
      }
    }

    // Unduh logo PNG brand langsung lewat R2 S3 SDK agar Remotion tidak menyentuh r2.dev
    let localLogoPath: string | null = null;
    const logoKeyFromBp = extractR2KeyFromUrl(blueprint.logoUrl);
    let resolvedLogoR2Key = logoKeyFromBp;
    if (!resolvedLogoR2Key && project.brand_kit_id) {
      const { data: kit } = await supabase
        .from("brand_kits")
        .select("logo_r2_key")
        .eq("id", project.brand_kit_id)
        .single();
      if (kit?.logo_r2_key) resolvedLogoR2Key = kit.logo_r2_key;
    }
    if (resolvedLogoR2Key) {
      try {
        const logoBuf = await downloadFromR2(resolvedLogoR2Key);
        const logoExt = path.extname(resolvedLogoR2Key).toLowerCase() || ".png";
        localLogoPath = path.join(workDir, `brand-logo${logoExt}`);
        fs.writeFileSync(localLogoPath, logoBuf);
      } catch (logoErr) {
        console.warn(
          "[video-rerender] Gagal unduh logo R2 lokal:",
          logoErr instanceof Error ? logoErr.message : logoErr
        );
      }
    }

    let localCustomBgmPath: string | null = null;
    if (blueprint.audioMix?.bgmPreset === "custom") {
      const bgmKey =
        blueprint.audioMix.bgmCustomR2Key ||
        extractR2KeyFromUrl(blueprint.audioMix.bgmCustomUrl);
      if (bgmKey) {
        try {
          const bgmBuf = await downloadFromR2(bgmKey);
          const bgmExt = path.extname(bgmKey).toLowerCase() || ".mp3";
          localCustomBgmPath = path.join(workDir, `custom-bgm${bgmExt}`);
          fs.writeFileSync(localCustomBgmPath, bgmBuf);
        } catch (bgmErr) {
          console.warn(
            "[video-rerender] Gagal unduh BGM kustom dari R2:",
            bgmErr instanceof Error ? bgmErr.message : bgmErr
          );
        }
      }
    }

    // Unduh aset gambar/stiker overlay yang ditambahkan user di studio dari R2
    const localOverlayAssets = new Map<string, string>();
    let ovDlIdx = 1;
    for (const ov of blueprint.overlayAssets || []) {
      const ovKey = ov.r2Key || extractR2KeyFromUrl(ov.url);
      if (ovKey) {
        try {
          const buf = await downloadFromR2(ovKey);
          const ext = path.extname(ovKey).toLowerCase() || ".png";
          const localPath = path.join(workDir, `overlay-${ovDlIdx++}${ext}`);
          fs.writeFileSync(localPath, buf);
          localOverlayAssets.set(ov.id, localPath);
        } catch (ovErr) {
          console.warn(
            `[video-rerender] Gagal unduh overlay asset ${ovKey}:`,
            ovErr instanceof Error ? ovErr.message : ovErr
          );
        }
      }
    }

    const resLabel = blueprint.exportResolution === "720p" ? "720p" : "1080p";
    await updateRenderJob(renderJobId, {
      progress_pct: 30,
      current_step: `Remotion merender MP4 ${resLabel} sesuai editanmu...`,
    });

    const finalMp4Path = path.join(workDir, "final-rerender.mp4");
    let lastPct = 30;

    if (await isRenderJobCancelled(renderJobId)) {
      console.log(`[video-rerender] Job ${renderJobId} dibatalkan sebelum render.`);
      return;
    }

    try {
      await renderVideoWithRemotion({
        blueprint,
        outputPath: finalMp4Path,
        localProxyFiles,
        localOverlayAssets,
        localLogoPath,
        localVoiceoverPath,
        localCustomBgmPath,
        shouldCancel: () => isRenderJobCancelled(renderJobId),
        onProgress: (p) => {
          const mapped = 30 + Math.round(p * 60);
          if (mapped >= lastPct + 5) {
            lastPct = mapped;
            void updateRenderJob(renderJobId, {
              progress_pct: Math.min(92, mapped),
              current_step: `Remotion merender MP4 ${resLabel} (${Math.round(p * 100)}%)...`,
            });
          }
        },
      });
    } catch (renderErr) {
      if (await isRenderJobCancelled(renderJobId)) {
        console.log(`[video-rerender] Render ${renderJobId} dihentikan karena dibatalkan user.`);
        return;
      }
      throw renderErr;
    }

    if (await isRenderJobCancelled(renderJobId)) {
      return;
    }

    const thumbPath = path.join(workDir, "thumb.jpg");
    const hasThumb = await extractThumbnailFrame({
      inputPath: finalMp4Path,
      outputPath: thumbPath,
      timestampSec: Math.min(1.0, computeVideoDurationSec(blueprint) * 0.2),
    });

    const mp4Buf = fs.readFileSync(finalMp4Path);
    const mp4Key = `outputs/${userId}/${projectId}/video-${Date.now()}.mp4`;
    const uploadedMp4 = await uploadToR2(mp4Key, mp4Buf, "video/mp4");

    let thumbUrl: string | null = project.canva_thumbnail_url ?? null;
    if (hasThumb) {
      const thumbBuf = fs.readFileSync(thumbPath);
      const thumbKey = `outputs/${userId}/${projectId}/thumb-${Date.now()}.jpg`;
      const uploadedThumb = await uploadToR2(thumbKey, thumbBuf, "image/jpeg");
      thumbUrl = uploadedThumb.publicUrl;
    }

    await supabase
      .from("media_assets")
      .delete()
      .eq("project_id", projectId)
      .eq("role", "output_video");

    await supabase.from("media_assets").insert({
      user_id: userId,
      project_id: projectId,
      role: "output_video",
      r2_key: uploadedMp4.r2Key,
      public_url: uploadedMp4.publicUrl,
      file_name: `${project.title.slice(0, 60)}.mp4`,
      mime_type: "video/mp4",
      size_bytes: mp4Buf.length,
      duration_sec: computeVideoDurationSec(blueprint),
    });

    await supabase
      .from("projects")
      .update({
        status: "ready",
        canva_thumbnail_url: thumbUrl,
        error_message: null,
      })
      .eq("id", projectId);

    await updateRenderJob(renderJobId, {
      status: "completed",
      progress_pct: 100,
      current_step: aiRevisionSummary
        ? `Revisi AI & Export MP4 ${resLabel} selesai: ${aiRevisionSummary}`
        : `Export MP4 ${resLabel} selesai!`,
      finished_at: new Date().toISOString(),
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
