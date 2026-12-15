import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  DEFAULT_BRAND_TOKENS,
  type CarouselBlueprint,
} from "@studio/shared";
import { MONOREPO_ROOT, workerEnv } from "../lib/env.js";
import {
  closeRendererBrowser,
  renderCarouselSlides,
} from "../renderers/playwright.renderer.js";

async function main() {
  console.log("🧪 Menjalankan Playwright Carousel Renderer & SSRF Guard Smoke Test...");
  console.log(`   PLAYWRIGHT_BROWSERS_PATH = ${workerEnv.playwrightBrowsersPath}`);

  // Buat gambar contoh sintetis 1080x1080 dengan sharp (tanpa internet)
  const samplePhotoBuf = await sharp({
    create: {
      width: 1080,
      height: 1080,
      channels: 3,
      background: { r: 28, g: 45, b: 74 },
    },
  })
    .jpeg({ quality: 85 })
    .toBuffer();

  const samplePhotoDataUri = `data:image/jpeg;base64,${samplePhotoBuf.toString("base64")}`;

  const sampleBlueprint: CarouselBlueprint = {
    conceptTitle: "Smoke Test Bespoke AI + Preset 1080x1350",
    canvaBrief: "",
    canvaFormat: "Instagram Post (4:5)",
    designTokens: {
      ...DEFAULT_BRAND_TOKENS,
      palette: {
        primary: "#0066CC",
        secondary: "#0A2540",
        accent: "#FFD400",
        background: "#FFFFFF",
        surface: "#F4F7FB",
        textPrimary: "#0A2540",
        textMuted: "#334E68",
      },
      cornerRadius: "sharp",
      photoTreatment: "monochrome_bw",
    },
    slides: [
      {
        slideNumber: 1,
        layout: "ai_bespoke",
        eyebrow: "EDITORIAL COVER",
        headline: "Desain Kustom Mengikuti GSM Brand Kamu.",
        highlightWord: "",
        body: "Komposisi poster editorial dengan blok warna solid, motif geometris SVG, dan foto monokrom.",
        bullets: [],
        photoAssetId: "sample-photo-1",
        photoAssetIds: ["sample-photo-1"],
        iconName: "flame",
        ctaLabel: "",
        customHtml: `
          <div style="width:1080px;height:1350px;position:relative;overflow:hidden;background:var(--brand-primary);display:flex;flex-direction:column;">
            <svg width="220" height="360" viewBox="0 0 220 360" style="position:absolute;top:0;left:0;z-index:2;"><polygon points="0,0 180,0 180,100 0,200" fill="#FFFDF5"/><polygon points="0,200 180,100 180,220 0,320" fill="#FFFDF5"/></svg>
            <div style="padding:56px 72px 24px;display:flex;justify-content:center;color:#FFFFFF;z-index:3;">{{LOGO}}</div>
            <div style="padding:36px 88px 48px 220px;z-index:3;color:#FFFFFF;">
              <h1 style="font-family:var(--font-heading);font-size:84px;line-height:1.06;margin:0;">{{HEADLINE}}</h1>
            </div>
            <div style="height:18px;width:82%;background:#FFFFFF;z-index:3;"></div>
            <div style="flex:1;position:relative;overflow:hidden;">
              <img src="{{PHOTO_1}}" class="brand-photo" style="width:100%;height:100%;object-fit:cover;" />
              <div style="position:absolute;bottom:36px;right:56px;color:#FFFFFF;font-size:28px;font-weight:700;">{{SLIDE_NUM}}</div>
            </div>
          </div>
        `,
      },
      {
        slideNumber: 2,
        layout: "listicle_steps",
        eyebrow: "LANGKAH CEPAT",
        headline: "Sistem Otomatis Dari Brief Langsung Jadi Siap Posting",
        highlightWord: "Otomatis",
        body: "Semua warna, font, dan struktur slide dikunci oleh Brand Kit.",
        bullets: [
          "Upload foto produk mentah dari HP kamu",
          "AI menyusun desain kustom HTML/SVG sesuai GSM",
          "Revisi cepat teks atau foto tanpa biaya AI tambahan",
        ],
        photoAssetId: "sample-photo-1",
        photoAssetIds: ["sample-photo-1"],
        iconName: "zap",
        ctaLabel: "",
        customHtml: "",
      },
      {
        slideNumber: 3,
        layout: "cta_closing",
        eyebrow: "SIAP COBA?",
        headline: "Simpan Postingan Ini Untuk Ide Konten Berikutnya!",
        highlightWord: "Simpan",
        body: "Bagikan ke tim marketing kamu biar produksi konten makin ngebut.",
        bullets: [],
        photoAssetId: null,
        photoAssetIds: [],
        iconName: "bookmark",
        ctaLabel: "Save & Share Sekarang",
        customHtml: "",
      },
    ],
    caption: "Produksi konten carousel sekarang tidak perlu makan waktu berjam-jam.",
    hashtags: ["#carouselinstagram", "#tipsumkm", "#kontenkreator"],
  };

  // Suntikkan tag gambar ilegal ke slide 1 untuk memverifikasi SSRF firewall memblokirnya!
  const ssrfProbeUrl = "http://127.0.0.1:9999/internal-secret.png";
  const rendered = await renderCarouselSlides({
    blueprint: sampleBlueprint,
    brandName: "Kopi Nusantara",
    photoDataUriByAssetId: { "sample-photo-1": samplePhotoDataUri },
    extraUnsafeTestTagForFirstSlide: `<img src="${ssrfProbeUrl}" style="display:none" />`,
  });

  const outDir = path.join(MONOREPO_ROOT, "test-output");
  fs.mkdirSync(outDir, { recursive: true });

  assert.equal(rendered.length, 3, "Harus menghasilkan tepat 3 slide");

  for (const slide of rendered) {
    const meta = await sharp(slide.pngBuffer).metadata();
    assert.equal(meta.format, "png", `Slide ${slide.slideNumber} harus PNG`);
    assert.equal(meta.width, 1080, `Slide ${slide.slideNumber} lebar harus 1080px`);
    assert.equal(meta.height, 1350, `Slide ${slide.slideNumber} tinggi harus 1350px`);

    const outPath = path.join(outDir, `smoke-slide-0${slide.slideNumber}.png`);
    fs.writeFileSync(outPath, slide.pngBuffer);
    console.log(
      `   ✅ Slide ${slide.slideNumber} tersimpan (${meta.width}x${meta.height}, ${Math.round(slide.pngBuffer.length / 1024)} KB) -> ${outPath}`
    );
  }

  // Verifikasi proteksi SSRF bekerja!
  const blockedOnSlide1 = rendered[0]?.blockedUrls || [];
  assert.ok(
    blockedOnSlide1.includes(ssrfProbeUrl),
    `SSRF Guard HARUS memblokir ${ssrfProbeUrl}, blocked=${JSON.stringify(blockedOnSlide1)}`
  );
  console.log(`   🛡️  SSRF Guard terverifikasi memblokir request ilegal: ${ssrfProbeUrl}`);

  await closeRendererBrowser();
  console.log("🎉 Semua pengujian Playwright Renderer & keamanan lulus!");
}

main().catch(async (err) => {
  console.error("❌ Renderer test gagal:", err);
  await closeRendererBrowser();
  process.exit(1);
});
