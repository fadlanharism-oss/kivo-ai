import { z } from "zod";
import { BrandDesignTokensSchema, DEFAULT_BRAND_TOKENS } from "./brand-kit.js";

export const VideoPacingSchema = z.enum([
  "fast_tiktok",
  "balanced_reels",
  "calm_story",
]);

export const VideoSubtitleStyleSchema = z.enum([
  "bold_pill",
  "kinetic_pop",
  "minimal_editorial",
]);

export const VideoVoiceoverModeSchema = z.enum([
  "auto",
  "always_tts",
  "original_only",
]);

export const VideoTtsVoiceSchema = z.enum([
  "id_female",
  "id_male",
  "en_female",
  "en_male",
]);

export type VideoTtsVoice = z.infer<typeof VideoTtsVoiceSchema>;

export const VideoTransitionStyleSchema = z.enum([
  "auto_mix",
  "fade",
  "slide",
  "wipe",
  "flip",
  "none",
]);

export type VideoTransitionStyle = z.infer<typeof VideoTransitionStyleSchema>;

export const VideoBgmPresetSchema = z.enum([
  "none",
  "lofi_chill",
  "upbeat_pop",
  "energetic_tiktok",
  "warm_acoustic",
  "custom",
]);

export type VideoBgmPreset = z.infer<typeof VideoBgmPresetSchema>;

export const VIDEO_BGM_CATALOG: ReadonlyArray<{
  id: Exclude<VideoBgmPreset, "none" | "custom">;
  label: string;
  mood: string;
  fileName: string;
}> = [
  {
    id: "lofi_chill",
    label: "Lo-Fi Chill",
    mood: "Santai, estetik, cocok untuk edukasi & tips",
    fileName: "bgm-lofi-chill.mp3",
  },
  {
    id: "upbeat_pop",
    label: "Upbeat Pop Groove",
    mood: "Ceria, modern, cocok untuk produk & soft-selling",
    fileName: "bgm-upbeat-pop.mp3",
  },
  {
    id: "energetic_tiktok",
    label: "Energetic TikTok Beat",
    mood: "Cepat, punchy, cocok untuk transisi dinamis",
    fileName: "bgm-energetic-tiktok.mp3",
  },
  {
    id: "warm_acoustic",
    label: "Warm Acoustic Story",
    mood: "Hangat, natural, cocok untuk storytelling UMKM",
    fileName: "bgm-warm-acoustic.mp3",
  },
];

export const VideoAudioMixSchema = z.object({
  bgmPreset: VideoBgmPresetSchema.default("lofi_chill"),
  bgmCustomUrl: z.string().nullable().optional().default(null),
  bgmCustomR2Key: z.string().nullable().optional().default(null),
  bgmVolume: z.number().min(0).max(1).default(0.24),
  sfxEnabled: z.boolean().default(true),
  sfxVolume: z.number().min(0).max(1).default(0.42),
  audioAssetBaseUrl: z.string().optional().default("/api/audio"),
});

export type VideoAudioMix = z.infer<typeof VideoAudioMixSchema>;

export const DEFAULT_VIDEO_AUDIO_MIX: VideoAudioMix = {
  bgmPreset: "lofi_chill",
  bgmCustomUrl: null,
  bgmCustomR2Key: null,
  bgmVolume: 0.24,
  sfxEnabled: true,
  sfxVolume: 0.42,
  audioAssetBaseUrl: "/api/audio",
};

export const VideoVoiceoverSchema = z.object({
  enabled: z.boolean().default(false),
  mode: VideoVoiceoverModeSchema.default("auto"),
  voice: VideoTtsVoiceSchema.default("id_female"),
  speed: z.number().min(0.85).max(1.3).default(1.08),
  audioUrl: z.string().nullable().optional().default(null),
  audioR2Key: z.string().nullable().optional().default(null),
  volume: z.number().min(0).max(1.5).default(1),
  bgOriginalVolume: z.number().min(0).max(1).default(0.1),
});

export type VideoVoiceover = z.infer<typeof VideoVoiceoverSchema>;

export const DEFAULT_VIDEO_VOICEOVER: VideoVoiceover = {
  enabled: false,
  mode: "auto",
  voice: "id_female",
  speed: 1.08,
  audioUrl: null,
  audioR2Key: null,
  volume: 1,
  bgOriginalVolume: 0.1,
};

export const VideoBriefSchema = z.object({
  topic: z.string().min(5, "Topik/brief video minimal 5 karakter").max(2000),
  targetAudience: z.string().min(2).max(200).default("Audiens Instagram Reels & TikTok Indonesia"),
  goal: z
    .enum([
      "edukasi",
      "soft_selling",
      "storytelling",
      "tips_listicle",
      "awareness",
    ])
    .default("edukasi"),
  targetDurationSec: z.number().int().min(8).max(90).default(25),
  pacing: VideoPacingSchema.default("balanced_reels"),
  subtitleStyle: VideoSubtitleStyleSchema.default("bold_pill"),
  voiceoverMode: VideoVoiceoverModeSchema.default("auto"),
  ttsVoice: VideoTtsVoiceSchema.default("id_female"),
  ttsSpeed: z.number().min(0.85).max(1.3).default(1.08),
  transitionStyle: VideoTransitionStyleSchema.default("auto_mix"),
  bgmPreset: VideoBgmPresetSchema.default("lofi_chill"),
  bgmCustomUrl: z.string().nullable().optional(),
  bgmCustomR2Key: z.string().nullable().optional(),
  sfxEnabled: z.boolean().default(true),
  ctaText: z.string().max(160).optional(),
  outputLanguage: z.enum(["id", "en"]).default("id"),
  additionalNotes: z.string().max(1000).optional(),
});

export type VideoBrief = z.infer<typeof VideoBriefSchema>;

export const VideoClipSegmentSchema = z.object({
  id: z.string().min(1).max(80),
  sourceAssetId: z.string().min(1),
  proxyUrl: z.string().min(1),
  clipRole: z
    .enum(["talking_head", "b_roll", "product_hero", "closing"])
    .default("b_roll"),
  trimStartSec: z.number().min(0).default(0),
  trimEndSec: z.number().positive(),
  muted: z.boolean().default(false),
  volume: z.number().min(0).max(1.5).default(1),
  zoomEffect: z
    .enum(["none", "slow_zoom_in", "slow_zoom_out"])
    .default("none"),
  overlayBadge: z.string().max(48).optional().default(""),
});

export type VideoClipSegment = z.infer<typeof VideoClipSegmentSchema>;

export const VideoCaptionItemSchema = z.object({
  id: z.string().min(1).max(80),
  startSec: z.number().min(0),
  endSec: z.number().positive(),
  text: z.string().min(1).max(160),
  highlightWord: z.string().max(60).optional().default(""),
});

export type VideoCaptionItem = z.infer<typeof VideoCaptionItemSchema>;

export const VideoHookOverlaySchema = z.object({
  eyebrow: z.string().max(60).optional().default(""),
  headline: z.string().min(1).max(120),
  subheadline: z.string().max(160).optional().default(""),
  durationSec: z.number().min(1.5).max(8).default(3.2),
});

export const VideoCtaOverlaySchema = z.object({
  headline: z.string().max(100).optional().default(""),
  buttonLabel: z.string().min(1).max(60).default("Cek Link di Bio"),
  durationSec: z.number().min(1.5).max(6).default(2.8),
});

export const VideoExportResolutionSchema = z.enum(["720p", "1080p"]);
export type VideoExportResolution = z.infer<typeof VideoExportResolutionSchema>;

export const VideoOverlayPositionSchema = z.object({
  xPct: z.number().min(5).max(95),
  yPct: z.number().min(5).max(95),
});
export type VideoOverlayPosition = z.infer<typeof VideoOverlayPositionSchema>;

export const VideoLayoutPositionsSchema = z.object({
  hook: VideoOverlayPositionSchema.optional(),
  subtitle: VideoOverlayPositionSchema.optional(),
  cta: VideoOverlayPositionSchema.optional(),
});
export type VideoLayoutPositions = z.infer<typeof VideoLayoutPositionsSchema>;

export const DEFAULT_VIDEO_LAYOUT_POSITIONS = {
  hook: { xPct: 50, yPct: 24 },
  subtitle: { xPct: 50, yPct: 76 },
  cta: { xPct: 50, yPct: 72 },
} as const;

export const VideoOverlayAssetSchema = z.object({
  id: z.string().min(1).max(80),
  url: z.string().min(1),
  r2Key: z.string().nullable().optional().default(null),
  label: z.string().max(80).optional().default("Aset Gambar"),
  startSec: z.number().min(0).default(0),
  endSec: z.number().positive().default(3),
  xPct: z.number().min(5).max(95).default(50),
  yPct: z.number().min(5).max(95).default(35),
  widthPct: z.number().min(10).max(90).default(34),
  opacity: z.number().min(0.1).max(1).default(1),
});
export type VideoOverlayAsset = z.infer<typeof VideoOverlayAssetSchema>;

export const VideoRevisionEntrySchema = z.object({
  id: z.string(),
  instruction: z.string().min(1).max(2000),
  summary: z.string().max(1000),
  status: z.enum(["completed", "failed"]),
  createdAt: z.string(),
});
export type VideoRevisionEntry = z.infer<typeof VideoRevisionEntrySchema>;

export const VideoBlueprintSchema = z.object({
  version: z.literal(1).default(1),
  conceptTitle: z.string().min(2).max(160),
  brandName: z.string().min(1).max(100).default("Kivo"),
  logoUrl: z.string().nullable().optional().default(null),
  fps: z.number().int().min(24).max(60).default(30),
  width: z.number().int().min(360).max(1920).default(1080),
  height: z.number().int().min(640).max(1920).default(1920),
  exportResolution: VideoExportResolutionSchema.optional(),
  subtitleStyle: VideoSubtitleStyleSchema.default("bold_pill"),
  transitionStyle: VideoTransitionStyleSchema.optional().default("auto_mix"),
  transitionDurationSec: z.number().min(0).max(0.8).optional().default(0.35),
  designTokens: BrandDesignTokensSchema.default(DEFAULT_BRAND_TOKENS),
  hookOverlay: VideoHookOverlaySchema,
  ctaOverlay: VideoCtaOverlaySchema,
  layoutPositions: VideoLayoutPositionsSchema.optional(),
  overlayAssets: z.array(VideoOverlayAssetSchema).max(20).optional(),
  videoRevisions: z.array(VideoRevisionEntrySchema).max(30).optional(),
  clips: z.array(VideoClipSegmentSchema).min(1).max(24),
  captions: z.array(VideoCaptionItemSchema).max(120).default([]),
  voiceover: VideoVoiceoverSchema.optional().default(DEFAULT_VIDEO_VOICEOVER),
  audioMix: VideoAudioMixSchema.optional().default(DEFAULT_VIDEO_AUDIO_MIX),
  caption: z.string().min(5).max(2200),
  hashtags: z.array(z.string().min(2).max(60)).max(20).default([]),
});

export type VideoBlueprint = z.infer<typeof VideoBlueprintSchema>;

/**
 * Menghitung jumlah frame transisi efektif antar klip secara aman (selalu < 40% dari klip terpendek)
 * agar @remotion/transitions <TransitionSeries> tidak pernah error durasi overlap.
 */
export function computeEffectiveTransitionFrames(
  blueprint: Pick<
    VideoBlueprint,
    "clips" | "fps" | "transitionStyle" | "transitionDurationSec"
  >
): number {
  const style = blueprint.transitionStyle ?? "auto_mix";
  const durSec = blueprint.transitionDurationSec ?? 0.35;
  if (style === "none" || durSec <= 0 || blueprint.clips.length <= 1) {
    return 0;
  }
  const fps = blueprint.fps || 30;
  const desiredFrames = Math.max(4, Math.round(durSec * fps));
  const minClipFrames = blueprint.clips.reduce((min, clip) => {
    const f = Math.max(15, Math.round((clip.trimEndSec - clip.trimStartSec) * fps));
    return Math.min(min, f);
  }, Number.POSITIVE_INFINITY);

  const safeCap = Math.max(0, Math.floor(minClipFrames * 0.4));
  return Math.min(desiredFrames, safeCap);
}

/**
 * Menghitung total frame Remotion secara deterministik dan anti-crash (selalu >= 60 frame),
 * termasuk pengurangan overlap dari transisi antar klip (<TransitionSeries>).
 */
export function computeVideoTotalFrames(blueprint: VideoBlueprint): number {
  const fps = blueprint.fps || 30;
  const sumClipFrames = blueprint.clips.reduce((acc, clip) => {
    const segFrames = Math.max(
      15,
      Math.round(Math.max(0.5, clip.trimEndSec - clip.trimStartSec) * fps)
    );
    return acc + segFrames;
  }, 0);
  const transitionFrames = computeEffectiveTransitionFrames(blueprint);
  const overlapFrames =
    Math.max(0, blueprint.clips.length - 1) * transitionFrames;
  const maxFrames = Math.round(120 * fps);
  return Math.min(maxFrames, Math.max(60, sumClipFrames - overlapFrames));
}

/**
 * Menghitung total durasi video dalam detik dari semua segmen klip (dikurangi overlap transisi).
 */
export function computeVideoDurationSec(blueprint: VideoBlueprint): number {
  const fps = blueprint.fps || 30;
  const frames = computeVideoTotalFrames(blueprint);
  return Number((frames / fps).toFixed(2));
}

/**
 * Menormalkan timeline EDL agar Remotion tidak pernah crash karena
 * trimEndSec <= trimStartSec atau caption di luar durasi total video.
 */
export function sanitizeVideoBlueprint(input: VideoBlueprint): VideoBlueprint {
  const clips = input.clips.map((c, idx) => {
    const start = Math.max(0, Number(c.trimStartSec.toFixed(2)));
    const end = Math.max(start + 0.5, Number(c.trimEndSec.toFixed(2)));
    return {
      ...c,
      id: c.id || `clip-${idx + 1}`,
      trimStartSec: start,
      trimEndSec: end,
    };
  });

  const totalSec = computeVideoDurationSec({ ...input, clips });

  const captions = input.captions
    .map((cap, idx) => {
      const start = Math.min(
        Math.max(0, Number(cap.startSec.toFixed(2))),
        Math.max(0, totalSec - 0.4)
      );
      const end = Math.min(
        totalSec,
        Math.max(start + 0.4, Number(cap.endSec.toFixed(2)))
      );
      return {
        ...cap,
        id: cap.id || `cap-${idx + 1}`,
        startSec: start,
        endSec: end,
        text: cap.text.trim(),
      };
    })
    .filter((c) => c.text.length > 0 && c.endSec > c.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  const overlayAssets = Array.isArray(input.overlayAssets)
    ? input.overlayAssets
        .map((a, idx) => {
          const start = Math.min(
            Math.max(0, Number(a.startSec.toFixed(2))),
            Math.max(0, totalSec - 0.3)
          );
          const end = Math.min(
            totalSec,
            Math.max(start + 0.3, Number(a.endSec.toFixed(2)))
          );
          return {
            ...a,
            id: a.id || `ov-${idx + 1}`,
            startSec: start,
            endSec: end,
            xPct: Math.min(95, Math.max(5, Number(a.xPct.toFixed(1)))),
            yPct: Math.min(95, Math.max(5, Number(a.yPct.toFixed(1)))),
            widthPct: Math.min(90, Math.max(10, Number(a.widthPct.toFixed(1)))),
          };
        })
        .filter((a) => a.endSec > a.startSec)
    : undefined;

  return {
    ...input,
    clips,
    captions,
    ...(overlayAssets ? { overlayAssets } : {}),
    hookOverlay: {
      ...input.hookOverlay,
      durationSec: Math.min(
        Math.max(1.5, input.hookOverlay.durationSec),
        Math.max(1.5, totalSec * 0.6)
      ),
    },
    ctaOverlay: {
      ...input.ctaOverlay,
      durationSec: Math.min(
        Math.max(1.5, input.ctaOverlay.durationSec),
        Math.max(1.5, totalSec * 0.5)
      ),
    },
  };
}
