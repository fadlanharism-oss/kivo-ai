import { z } from "zod";
import { BrandDesignTokensSchema } from "./brand-kit.js";

export const CAROUSEL_LAYOUTS = [
  "ai_bespoke",
  "cover_hero_overlay",
  "photo_top_editorial",
  "split_showcase",
  "bold_quote_highlight",
  "listicle_steps",
  "cta_closing",
] as const;

export type CarouselLayout = (typeof CAROUSEL_LAYOUTS)[number];

export const ALLOWED_ICONS = [
  "sparkles",
  "check-circle",
  "flame",
  "arrow-right",
  "star",
  "zap",
  "lightbulb",
  "target",
  "heart",
  "bookmark",
  "message-circle",
  "trending-up",
  "shield-check",
  "clock",
] as const;

export const CarouselBriefSchema = z.object({
  topic: z.string().min(5, "Topik/brief minimal 5 karakter").max(2000),
  targetAudience: z.string().min(2).max(300).default("Audiens Instagram & TikTok Indonesia"),
  goal: z
    .enum(["edukasi", "soft_selling", "storytelling", "tips_listicle", "awareness"])
    .default("edukasi"),
  slideCount: z.number().int().min(3).max(10).default(6),
  ctaText: z.string().max(240).optional(),
  outputLanguage: z.enum(["id", "en"]).default("id"),
  additionalNotes: z.string().max(1000).optional(),
});

export type CarouselBrief = z.infer<typeof CarouselBriefSchema>;

export const CarouselSlideSchema = z.object({
  slideNumber: z.number().int().min(1).max(10),
  layout: z.enum(CAROUSEL_LAYOUTS),
  eyebrow: z.string().max(80).optional().default(""),
  headline: z.string().min(1).max(180),
  highlightWord: z.string().max(60).optional().default(""),
  body: z.string().max(550).optional().default(""),
  bullets: z.array(z.string().max(160)).max(6).optional().default([]),
  // Foto utama (kompatibel Quick Edit lama) + dukungan multi-foto untuk kolase/grid!
  photoAssetId: z.string().nullable().optional().default(null),
  photoAssetIds: z.array(z.string()).max(9).optional().default([]),
  iconName: z.enum(ALLOWED_ICONS).optional().default("sparkles"),
  ctaLabel: z.string().max(100).optional().default(""),
  // HTML/CSS/SVG kustom 1080x1350 buatan AI Art Director dengan placeholder aman:
  // {{EYEBROW}}, {{HEADLINE}}, {{BODY}}, {{CTA}}, {{BRAND_NAME}}, {{SLIDE_NUM}}, {{LOGO}}, {{PHOTO_1}}..{{PHOTO_9}}
  customHtml: z.string().max(16000).optional().default(""),
});

export type CarouselSlide = z.infer<typeof CarouselSlideSchema>;

export const CanvaRevisionEntrySchema = z.object({
  id: z.string(),
  instruction: z.string().min(1).max(2000),
  targetPages: z.union([z.literal("all"), z.array(z.number().int().min(1).max(20))]),
  summary: z.string().max(1000),
  status: z.enum(["completed", "failed"]),
  createdAt: z.string(),
});

export type CanvaRevisionEntry = z.infer<typeof CanvaRevisionEntrySchema>;

export const CarouselBlueprintSchema = z.object({
  conceptTitle: z.string().min(2).max(140),
  designTokens: BrandDesignTokensSchema,
  canvaBrief: z.string().max(4000).optional().default(""),
  canvaFormat: z.string().max(80).optional().default("Instagram Post (4:5)"),
  slides: z.array(CarouselSlideSchema).min(3).max(10),
  caption: z.string().min(10).max(2200),
  hashtags: z.array(z.string().min(2).max(50)).max(20).default([]),
  canvaRevisions: z.array(CanvaRevisionEntrySchema).optional(),
});

export type CarouselBlueprint = z.infer<typeof CarouselBlueprintSchema>;

// Hook schema awal untuk Fase 2 (Video Keyframes + FFmpeg)
export const VideoClipCutSchema = z.object({
  order: z.number().int().min(1),
  assetId: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().positive(),
  overlayHook: z.string().max(120).optional(),
  transition: z.enum(["cut", "fade", "slideleft"]).default("cut"),
});

export const VideoBlueprintStubSchema = z.object({
  mode: z.enum(["talking_head", "broll_montage"]),
  hookText: z.string().max(140),
  clips: z.array(VideoClipCutSchema).min(1),
  caption: z.string().min(10).max(2200),
  hashtags: z.array(z.string()).default([]),
});

export type VideoBlueprintStub = z.infer<typeof VideoBlueprintStubSchema>;
