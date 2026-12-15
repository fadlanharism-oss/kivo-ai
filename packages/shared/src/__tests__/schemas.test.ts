import test from "node:test";
import assert from "node:assert/strict";
import {
  BrandDesignTokensSchema,
  CarouselBlueprintSchema,
  VideoBriefSchema,
  VideoBlueprintSchema,
  computeVideoTotalFrames,
  sanitizeVideoBlueprint,
  DEFAULT_BRAND_TOKENS,
  escapeHtml,
  sanitizeAiSlideHtml,
  sanitizeFilename,
  extractCanvaDesignId,
  estimateTokenCostUsd,
} from "../index.js";

test("BrandDesignTokensSchema menerima token valid dan menolak HEX tidak valid", () => {
  const valid = BrandDesignTokensSchema.safeParse(DEFAULT_BRAND_TOKENS);
  assert.equal(valid.success, true);

  const invalid = BrandDesignTokensSchema.safeParse({
    ...DEFAULT_BRAND_TOKENS,
    palette: { ...DEFAULT_BRAND_TOKENS.palette, primary: "red" },
  });
  assert.equal(invalid.success, false);
});

test("CarouselBlueprintSchema memvalidasi blueprint carousel lengkap", () => {
  const blueprint = {
    conceptTitle: "3 Kesalahan UMKM Saat Bikin Konten Reels",
    designTokens: DEFAULT_BRAND_TOKENS,
    slides: [
      {
        slideNumber: 1,
        layout: "cover_hero_overlay",
        eyebrow: "TIPS KONTEN UMKM",
        headline: "Kenapa Kontenmu Sepi Meski Sudah Posting Tiap Hari?",
        highlightWord: "Sepi",
        body: "Cek 3 kesalahan fatal yang sering tidak disadari kreator pemula.",
        bullets: [],
        photoAssetId: null,
        iconName: "flame",
        ctaLabel: "Geser ke kanan",
      },
      {
        slideNumber: 2,
        layout: "listicle_steps",
        eyebrow: "POIN 01",
        headline: "3 Detik Pertama Terlalu Lama Basa-Basi",
        highlightWord: "3 Detik",
        body: "Audiens langsung scroll kalau tidak ada hook yang menohok.",
        bullets: ["Mulai dari masalah audiens", "Pakai angka spesifik", "Visual kontras"],
        photoAssetId: null,
        iconName: "zap",
        ctaLabel: "",
      },
      {
        slideNumber: 3,
        layout: "cta_closing",
        eyebrow: "SIMPAN SEKARANG",
        headline: "Mau Kontenmu Lebih Rapi & Konsisten?",
        highlightWord: "Rapi",
        body: "Simpan postingan ini sebagai checklist sebelum upload konten berikutnya.",
        bullets: [],
        photoAssetId: null,
        iconName: "bookmark",
        ctaLabel: "Save & Share ke Tim Kamu",
      },
    ],
    caption: "Jangan sampai capek bikin konten tapi dilewatkan begitu saja! Simpan checklist ini ya.",
    hashtags: ["#tipsumkm", "#kontenkreator", "#instagramtips"],
  };

  const parsed = CarouselBlueprintSchema.safeParse(blueprint);
  assert.equal(parsed.success, true);
});

test("escapeHtml, sanitizeAiSlideHtml & sanitizeFilename mencegah XSS dan path traversal", () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script>'),
    "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"
  );
  const cleaned = sanitizeAiSlideHtml(
    '<div onclick="alert(1)"><script>evil()</script><p>Aman</p></div>'
  );
  assert.equal(cleaned.includes("<script"), false);
  assert.equal(cleaned.includes("onclick"), false);
  assert.equal(cleaned.includes("<p>Aman</p>"), true);
  assert.equal(sanitizeFilename("../../evil file (1).png"), "....evil_file_1_.png");
});

test("estimateTokenCostUsd dan extractCanvaDesignId bekerja akurat", () => {
  const cost = estimateTokenCostUsd("qwen/qwen3.7-flash", 100_000, 10_000);
  assert.equal(cost, 0.0043);
  assert.equal(
    extractCanvaDesignId("https://www.canva.com/design/DAG12345678/edit?utm_content=x"),
    "DAG12345678"
  );
  assert.equal(extractCanvaDesignId("DAG12345678"), "DAG12345678");
  assert.equal(extractCanvaDesignId("not-a-canva-link"), null);
});

test("VideoBriefSchema, VideoBlueprintSchema & sanitizeVideoBlueprint menjaga durasi dan frame aman", () => {
  const brief = VideoBriefSchema.safeParse({
    topic: "Review foam pembersih sepatu 5 menit langsung bersih",
    targetDurationSec: 20,
    pacing: "fast_tiktok",
    subtitleStyle: "bold_pill",
  });
  assert.equal(brief.success, true);

  const rawBlueprint = VideoBlueprintSchema.parse({
    conceptTitle: "Sepatu Kotor Jadi Kinclong 5 Menit",
    brandName: "Kickbrite",
    designTokens: DEFAULT_BRAND_TOKENS,
    hookOverlay: {
      eyebrow: "TIPS CEPAT",
      headline: "Sepatu Kotor Sebelum Nongkrong?",
      durationSec: 3,
    },
    ctaOverlay: {
      headline: "Coba Kickbrite Sekarang",
      buttonLabel: "Beli di Keranjang",
      durationSec: 2.5,
    },
    clips: [
      {
        id: "c1",
        sourceAssetId: "asset-1",
        proxyUrl: "https://example.com/proxy1.mp4",
        clipRole: "talking_head",
        trimStartSec: 2,
        trimEndSec: 1.5, // sengaja invalid untuk diuji normalisasinya!
      },
      {
        id: "c2",
        sourceAssetId: "asset-2",
        proxyUrl: "https://example.com/proxy2.mp4",
        clipRole: "b_roll",
        trimStartSec: 0,
        trimEndSec: 5,
      },
    ],
    captions: [
      { id: "cap1", startSec: 0, endSec: 2, text: "Sepatu kotor mendadak?" },
      { id: "cap2", startSec: 99, endSec: 120, text: "Teks di luar durasi" },
    ],
    caption: "Bersihkan sepatumu dalam 5 menit tanpa ribet!",
    hashtags: ["#kickbrite", "#cucisepatu"],
  });

  const clean = sanitizeVideoBlueprint(rawBlueprint);
  assert.ok(clean.clips[0].trimEndSec >= clean.clips[0].trimStartSec + 0.5);
  // Dengan transitionStyle default "auto_mix", overlap aman dibatasi 40% dari klip terpendek (15*0.4 = 6 frame) -> 165 - 6 = 159 frame
  assert.equal(computeVideoTotalFrames(clean), 159);
  assert.equal(
    computeVideoTotalFrames({ ...clean, transitionStyle: "none" }),
    Math.round(5.5 * 30)
  );
  assert.ok(clean.captions.every((c) => c.endSec <= 5.3 && c.endSec > c.startSec));
});
