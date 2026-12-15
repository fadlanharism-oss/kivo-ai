import { chromium, type Browser } from "playwright";
import {
  type BrandDesignTokens,
  type CarouselBlueprint,
  type CarouselSlide,
  escapeHtml,
  sanitizeAiSlideHtml,
} from "@studio/shared";
import { workerEnv } from "../lib/env.js";

const SLIDE_WIDTH = 1080;
const SLIDE_HEIGHT = 1350;

const ICON_SVG_MAP: Record<string, string> = {
  sparkles:
    '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M5 3v4M3 5h4M19 17v4M17 19h4"/>',
  "check-circle":
    '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  flame:
    '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  target:
    '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  heart:
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  "message-circle": '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  "trending-up":
    '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  "shield-check":
    '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
};

function renderIconSvg(name: string | undefined, size = 28, color = "currentColor"): string {
  const paths = ICON_SVG_MAP[name || "sparkles"] || ICON_SVG_MAP.sparkles;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${escapeHtml(color)}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(15,23,42,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function getCornerRadiusPx(radius: BrandDesignTokens["cornerRadius"]): string {
  if (radius === "sharp") return "0px";
  if (radius === "pill") return "32px";
  return "20px";
}

function getPhotoFilterCss(treatment: BrandDesignTokens["photoTreatment"]): string {
  switch (treatment) {
    case "monochrome_bw":
      return "grayscale(100%) contrast(1.08)";
    case "duotone_brand":
      return "grayscale(100%) contrast(1.12)";
    case "high_contrast_editorial":
      return "contrast(1.14) saturate(0.92)";
    case "warm_film":
      return "sepia(0.18) contrast(1.04) saturate(1.08)";
    default:
      return "none";
  }
}

function formatHeadlineWithHighlight(
  headline: string,
  highlightWord: string | undefined,
  accentColor: string,
  onDark = false
): string {
  const safeHeadline = escapeHtml(headline);
  const safeHighlight = escapeHtml((highlightWord || "").trim());
  if (!safeHighlight) return safeHeadline;

  const escapedRegex = safeHighlight.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escapedRegex})`, "i");
  const style = onDark
    ? `background:${accentColor};color:#FFFFFF;padding:2px 14px;border-radius:6px;display:inline-block;`
    : `background:${accentColor}26;color:${accentColor};padding:0 10px;border-radius:6px;box-decoration-break:clone;`;
  return safeHeadline.replace(regex, `<span style="${style}">$1</span>`);
}

function buildGoogleFontsLink(tokens: BrandDesignTokens): string {
  const fonts = Array.from(
    new Set([tokens.typography.headingFont, tokens.typography.bodyFont])
  )
    .map((f) => f.trim().replace(/\s+/g, "+"))
    .map(
      (f) =>
        `family=${encodeURIComponent(f).replace(/%2B/g, "+")}:wght@400;500;600;700;800;900`
    )
    .join("&");
  return `https://fonts.googleapis.com/css2?${fonts}&display=swap`;
}

/**
 * Menyuntikkan placeholder aman ke HTML kustom buatan AI Art Director.
 * Karena placeholder diisi saat render, Quick Edit teks & foto tetap berjalan di $0 biaya AI!
 */
function hydrateBespokeHtml(params: {
  slide: CarouselSlide;
  totalSlides: number;
  tokens: BrandDesignTokens;
  brandName: string;
  slidePhotoDataUris: string[];
  logoDataUri?: string | null;
}): string {
  const { slide, totalSlides, tokens, brandName, slidePhotoDataUris, logoDataUri } =
    params;

  let html = sanitizeAiSlideHtml(slide.customHtml || "");

  const slideNum = String(slide.slideNumber).padStart(2, "0");
  const totalNum = String(totalSlides).padStart(2, "0");
  const safeBrand = escapeHtml(brandName || "Brand Studio");
  const safeHeadlinePlain = escapeHtml(slide.headline || "");
  const safeBody = escapeHtml(slide.body || "").replace(/\n/g, "<br/>");
  const safeEyebrow = escapeHtml(slide.eyebrow || "");
  const safeCta = escapeHtml(slide.ctaLabel || tokens.ctaStyle || "");

  const logoHtml = logoDataUri
    ? `<img src="${logoDataUri}" alt="${safeBrand}" style="height:56px;max-width:260px;object-fit:contain;display:block;" />`
    : `<div style="display:inline-flex;align-items:center;gap:10px;font-family:var(--font-heading);font-weight:900;font-size:24px;letter-spacing:0.08em;text-transform:uppercase;">${safeBrand}</div>`;

  const bulletsHtml = (slide.bullets || [])
    .map((b) => `<li>${escapeHtml(b)}</li>`)
    .join("");

  html = html
    .replaceAll("{{HEADLINE_PLAIN}}", safeHeadlinePlain)
    .replaceAll("{{HEADLINE}}", safeHeadlinePlain)
    .replaceAll("{{EYEBROW}}", safeEyebrow)
    .replaceAll("{{BODY}}", safeBody)
    .replaceAll("{{CTA}}", safeCta)
    .replaceAll("{{BRAND_NAME}}", safeBrand)
    .replaceAll("{{SLIDE_NUM}}", slideNum)
    .replaceAll("{{TOTAL_SLIDES}}", totalNum)
    .replaceAll("{{LOGO}}", logoHtml)
    .replaceAll("{{BULLETS_LI}}", bulletsHtml);

  // Fallback gradient SVG data URI jika AI menulis {{PHOTO_N}} tapi user tidak punya cukup foto
  const fallbackPhotoDataUri = `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${tokens.palette.primary}"/><stop offset="100%" stop-color="${tokens.palette.secondary}"/></linearGradient></defs><rect width="800" height="800" fill="url(#g)"/></svg>`
  )}`;

  for (let i = 1; i <= 9; i++) {
    const uri =
      slidePhotoDataUris[i - 1] ||
      slidePhotoDataUris[(i - 1) % Math.max(1, slidePhotoDataUris.length)] ||
      fallbackPhotoDataUri;
    html = html.replaceAll(`{{PHOTO_${i}}}`, uri);
  }

  return `<div style="width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;position:relative;overflow:hidden;">${html}</div>`;
}

function buildPresetSlideBodyHtml(params: {
  slide: CarouselSlide;
  totalSlides: number;
  tokens: BrandDesignTokens;
  photoDataUri?: string | null;
  brandName: string;
  logoDataUri?: string | null;
}): string {
  const { slide, totalSlides, tokens, photoDataUri, brandName, logoDataUri } =
    params;
  const p = tokens.palette;
  const radius = getCornerRadiusPx(tokens.cornerRadius);
  const photoFilter = getPhotoFilterCss(tokens.photoTreatment);
  const safeEyebrow = escapeHtml(slide.eyebrow || "");
  const safeBody = escapeHtml(slide.body || "");
  const safeCta = escapeHtml(slide.ctaLabel || "");
  const safeBrand = escapeHtml(brandName || "Brand Studio");
  const slideCounter = `${String(slide.slideNumber).padStart(2, "0")}`;

  const footerHtml = (onDark: boolean) => `
    <div style="display:flex;align-items:center;justify-content:space-between;width:100%;padding-top:24px;border-top:1px solid ${onDark ? "rgba(255,255,255,0.22)" : `${p.textPrimary}18`};">
      <div style="display:flex;align-items:center;gap:14px;">
        ${
          logoDataUri
            ? `<img src="${logoDataUri}" style="height:42px;width:auto;object-fit:contain;" />`
            : `<div style="width:36px;height:36px;border-radius:${radius};background:${p.accent};display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:18px;">${escapeHtml(brandName.slice(0, 1).toUpperCase() || "A")}</div>`
        }
        <span style="font-size:22px;font-weight:700;letter-spacing:0.02em;color:${onDark ? "#FFFFFF" : p.textPrimary};opacity:0.92;">${safeBrand}</span>
      </div>
      <span style="font-size:22px;font-weight:700;color:${onDark ? "rgba(255,255,255,0.85)" : p.textMuted};">${slideCounter} / ${String(totalSlides).padStart(2, "0")}</span>
    </div>
  `;

  // 1. COVER HERO OVERLAY (memakai warna primary GSM asli, bukan navy hardcoded!)
  if (slide.layout === "cover_hero_overlay") {
    return `
      <div style="width:100%;height:100%;background:${p.primary};position:relative;display:flex;flex-direction:column;justify-content:space-between;padding:72px;overflow:hidden;">
        ${
          photoDataUri
            ? `<img src="${photoDataUri}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:${photoFilter};opacity:0.42;" />
               <div style="position:absolute;inset:0;background:linear-gradient(180deg, ${hexToRgba(p.primary, 0.35)} 0%, ${hexToRgba(p.primary, 0.78)} 58%, ${hexToRgba(p.primary, 0.96)} 100%);"></div>`
            : `<div style="position:absolute;inset:0;background:linear-gradient(145deg, ${p.primary} 0%, ${p.secondary} 70%, ${p.accent} 150%);"></div>`
        }
        <div style="position:relative;z-index:2;display:flex;justify-content:space-between;align-items:center;">
          ${
            safeEyebrow
              ? `<div style="display:inline-flex;align-items:center;gap:10px;background:${p.accent};color:#FFFFFF;padding:10px 22px;border-radius:${radius};font-size:20px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;">${safeEyebrow}</div>`
              : `<div></div>`
          }
          <div style="color:#FFFFFF;font-size:20px;font-weight:700;letter-spacing:0.08em;opacity:0.85;">SWIPE →</div>
        </div>

        <div style="position:relative;z-index:2;display:flex;flex-direction:column;gap:28px;margin-top:auto;margin-bottom:44px;">
          <h1 class="heading" style="font-size:74px;line-height:1.08;color:#FFFFFF;letter-spacing:-0.025em;margin:0;">
            ${formatHeadlineWithHighlight(slide.headline, slide.highlightWord, p.accent, true)}
          </h1>
          ${
            safeBody
              ? `<p style="font-size:30px;line-height:1.45;color:rgba(255,255,255,0.9);margin:0;max-width:92%;">${safeBody}</p>`
              : ""
          }
        </div>

        <div style="position:relative;z-index:2;">${footerHtml(true)}</div>
      </div>
    `;
  }

  // 2. PHOTO TOP EDITORIAL
  if (slide.layout === "photo_top_editorial") {
    return `
      <div style="width:100%;height:100%;background:${p.background};padding:64px;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;flex-direction:column;gap:34px;flex:1;">
          <div style="width:100%;height:560px;border-radius:${radius};overflow:hidden;background:${p.surface};border:1px solid ${p.textPrimary}18;position:relative;">
            ${
              photoDataUri
                ? `<img src="${photoDataUri}" style="width:100%;height:100%;object-fit:cover;filter:${photoFilter};" />`
                : `<div style="width:100%;height:100%;background:linear-gradient(135deg,${p.primary},${p.accent});display:flex;align-items:center;justify-content:center;">${renderIconSvg(slide.iconName, 96, "#FFFFFF")}</div>`
            }
            ${
              safeEyebrow
                ? `<div style="position:absolute;top:24px;left:24px;background:${p.primary};color:#FFFFFF;padding:10px 22px;border-radius:${radius};font-size:20px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;">${safeEyebrow}</div>`
                : ""
            }
          </div>

          <div style="display:flex;flex-direction:column;gap:20px;padding:0 8px;">
            <h2 class="heading" style="font-size:56px;line-height:1.12;color:${p.textPrimary};margin:0;letter-spacing:-0.02em;">
              ${formatHeadlineWithHighlight(slide.headline, slide.highlightWord, p.accent, false)}
            </h2>
            ${
              safeBody
                ? `<p style="font-size:29px;line-height:1.5;color:${p.textMuted};margin:0;">${safeBody}</p>`
                : ""
            }
          </div>
        </div>

        ${footerHtml(false)}
      </div>
    `;
  }

  // 3. SPLIT SHOWCASE
  if (slide.layout === "split_showcase") {
    const bulletsHtml = (slide.bullets || [])
      .map(
        (b) => `
          <div style="display:flex;align-items:flex-start;gap:16px;background:${p.surface};padding:20px 24px;border-radius:${radius};border:1px solid ${p.textPrimary}14;">
            <div style="margin-top:2px;flex-shrink:0;">${renderIconSvg("check-circle", 26, p.accent)}</div>
            <span style="font-size:25px;line-height:1.4;color:${p.textPrimary};font-weight:600;">${escapeHtml(b)}</span>
          </div>
        `
      )
      .join("");

    return `
      <div style="width:100%;height:100%;background:${p.background};padding:64px;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;flex-direction:column;gap:28px;flex:1;">
          ${
            safeEyebrow
              ? `<div style="display:inline-flex;align-items:center;gap:10px;color:${p.primary};font-size:22px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;">${safeEyebrow}</div>`
              : ""
          }
          <h2 class="heading" style="font-size:54px;line-height:1.14;color:${p.textPrimary};margin:0;">
            ${formatHeadlineWithHighlight(slide.headline, slide.highlightWord, p.accent, false)}
          </h2>

          <div style="display:grid;grid-template-columns:${photoDataUri ? "1fr 1.15fr" : "1fr"};gap:28px;flex:1;align-items:stretch;margin-top:8px;">
            ${
              photoDataUri
                ? `<div style="border-radius:${radius};overflow:hidden;"><img src="${photoDataUri}" style="width:100%;height:100%;object-fit:cover;filter:${photoFilter};" /></div>`
                : ""
            }
            <div style="display:flex;flex-direction:column;justify-content:center;gap:18px;">
              ${
                safeBody
                  ? `<p style="font-size:26px;line-height:1.5;color:${p.textMuted};margin:0 0 8px 0;">${safeBody}</p>`
                  : ""
              }
              ${bulletsHtml}
            </div>
          </div>
        </div>

        ${footerHtml(false)}
      </div>
    `;
  }

  // 4. BOLD QUOTE HIGHLIGHT
  if (slide.layout === "bold_quote_highlight") {
    return `
      <div style="width:100%;height:100%;background:${p.primary};padding:72px;display:flex;flex-direction:column;justify-content:space-between;position:relative;overflow:hidden;">
        <div style="display:flex;align-items:center;justify-content:space-between;position:relative;z-index:1;">
          <div style="display:inline-flex;align-items:center;gap:12px;background:rgba(255,255,255,0.14);padding:10px 22px;border-radius:${radius};color:#FFFFFF;font-size:22px;font-weight:700;">
            <span>${safeEyebrow || "INSIGHT"}</span>
          </div>
          ${
            photoDataUri
              ? `<img src="${photoDataUri}" style="width:112px;height:112px;border-radius:${radius};object-fit:cover;border:4px solid ${p.accent};filter:${photoFilter};" />`
              : ""
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:30px;position:relative;z-index:1;">
          <h2 class="heading" style="font-size:66px;line-height:1.15;color:#FFFFFF;margin:0;letter-spacing:-0.02em;">
            ${formatHeadlineWithHighlight(slide.headline, slide.highlightWord, p.accent, true)}
          </h2>
          ${
            safeBody
              ? `<p style="font-size:30px;line-height:1.5;color:rgba(255,255,255,0.86);margin:0;">${safeBody}</p>`
              : ""
          }
        </div>

        <div style="position:relative;z-index:1;">${footerHtml(true)}</div>
      </div>
    `;
  }

  // 5. LISTICLE STEPS
  if (slide.layout === "listicle_steps") {
    const items =
      (slide.bullets || []).length > 0
        ? slide.bullets
        : [slide.body].filter(Boolean);
    const listHtml = items
      .map(
        (item, idx) => `
          <div style="display:flex;align-items:center;gap:22px;background:${p.surface};padding:26px 30px;border-radius:${radius};border:1px solid ${p.textPrimary}14;">
            <div style="width:54px;height:54px;border-radius:${radius};background:${p.primary};color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:900;flex-shrink:0;">
              0${idx + 1}
            </div>
            <span style="font-size:28px;line-height:1.38;color:${p.textPrimary};font-weight:600;">${escapeHtml(item)}</span>
          </div>
        `
      )
      .join("");

    return `
      <div style="width:100%;height:100%;background:${p.background};padding:68px;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;flex-direction:column;gap:28px;flex:1;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <div style="display:inline-flex;align-items:center;gap:10px;background:${p.primary}1A;color:${p.primary};padding:10px 22px;border-radius:${radius};font-size:22px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;">
              <span>${safeEyebrow || "LANGKAH"}</span>
            </div>
            ${
              photoDataUri
                ? `<img src="${photoDataUri}" style="width:96px;height:96px;border-radius:${radius};object-fit:cover;filter:${photoFilter};" />`
                : ""
            }
          </div>

          <h2 class="heading" style="font-size:56px;line-height:1.14;color:${p.textPrimary};margin:0;">
            ${formatHeadlineWithHighlight(slide.headline, slide.highlightWord, p.accent, false)}
          </h2>

          ${
            safeBody && (slide.bullets || []).length > 0
              ? `<p style="font-size:27px;line-height:1.45;color:${p.textMuted};margin:0;">${safeBody}</p>`
              : ""
          }

          <div style="display:flex;flex-direction:column;gap:18px;margin-top:12px;">
            ${listHtml}
          </div>
        </div>

        ${footerHtml(false)}
      </div>
    `;
  }

  // 6. CTA CLOSING
  return `
    <div style="width:100%;height:100%;background:${p.primary};padding:72px;display:flex;flex-direction:column;justify-content:space-between;position:relative;overflow:hidden;">
      ${
        photoDataUri
          ? `<img src="${photoDataUri}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:${photoFilter};opacity:0.25;" />`
          : ""
      }
      <div style="display:flex;justify-content:center;position:relative;z-index:1;">
        <div style="display:inline-flex;align-items:center;gap:12px;background:rgba(255,255,255,0.14);padding:10px 24px;border-radius:${radius};color:#FFFFFF;font-size:22px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;">
          <span>${safeEyebrow || "SIMPAN & BAGIKAN"}</span>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;align-items:center;text-align:center;gap:30px;position:relative;z-index:1;padding:0 16px;">
        <h2 class="heading" style="font-size:66px;line-height:1.12;color:#FFFFFF;margin:0;">
          ${formatHeadlineWithHighlight(slide.headline, slide.highlightWord, p.accent, true)}
        </h2>
        ${
          safeBody
            ? `<p style="font-size:30px;line-height:1.5;color:rgba(255,255,255,0.88);margin:0;max-width:86%;">${safeBody}</p>`
            : ""
        }
        <div style="margin-top:12px;background:${p.accent};color:#FFFFFF;padding:22px 42px;border-radius:${radius};font-size:26px;font-weight:800;display:inline-flex;align-items:center;gap:14px;">
          <span>${safeCta || escapeHtml(tokens.ctaStyle)}</span>
        </div>
      </div>

      <div style="position:relative;z-index:1;">${footerHtml(true)}</div>
    </div>
  `;
}

export function buildSlideFullHtml(params: {
  slide: CarouselSlide;
  totalSlides: number;
  tokens: BrandDesignTokens;
  photoDataUri?: string | null;
  slidePhotoDataUris?: string[];
  brandName: string;
  logoDataUri?: string | null;
  extraUnsafeTestTag?: string;
}): string {
  const { tokens, slide } = params;
  const fontsLink = buildGoogleFontsLink(tokens);
  const headingFont = escapeHtml(tokens.typography.headingFont);
  const bodyFont = escapeHtml(tokens.typography.bodyFont);
  const headingWeight = tokens.typography.headingWeight;
  const photoFilter = getPhotoFilterCss(tokens.photoTreatment);
  const radius = getCornerRadiusPx(tokens.cornerRadius);

  const useBespoke =
    slide.layout === "ai_bespoke" &&
    Boolean(slide.customHtml && slide.customHtml.trim().length > 40);

  const bodyContent = useBespoke
    ? hydrateBespokeHtml({
        slide,
        totalSlides: params.totalSlides,
        tokens,
        brandName: params.brandName,
        slidePhotoDataUris:
          params.slidePhotoDataUris && params.slidePhotoDataUris.length > 0
            ? params.slidePhotoDataUris
            : params.photoDataUri
              ? [params.photoDataUri]
              : [],
        logoDataUri: params.logoDataUri,
      })
    : buildPresetSlideBodyHtml(params);

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=${SLIDE_WIDTH}, initial-scale=1.0" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="${fontsLink}" rel="stylesheet" />
  <style>
    :root {
      --brand-primary: ${tokens.palette.primary};
      --brand-secondary: ${tokens.palette.secondary};
      --brand-accent: ${tokens.palette.accent};
      --brand-bg: ${tokens.palette.background};
      --brand-surface: ${tokens.palette.surface};
      --brand-text: ${tokens.palette.textPrimary};
      --brand-muted: ${tokens.palette.textMuted};
      --brand-radius: ${radius};
      --photo-filter: ${photoFilter};
      --font-heading: '${headingFont}', '${bodyFont}', system-ui, sans-serif;
      --font-body: '${bodyFont}', system-ui, -apple-system, 'Segoe UI', sans-serif;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: ${SLIDE_WIDTH}px;
      height: ${SLIDE_HEIGHT}px;
      overflow: hidden;
      font-family: var(--font-body);
      -webkit-font-smoothing: antialiased;
      background: var(--brand-bg);
      color: var(--brand-text);
    }
    .heading, h1, h2, h3 {
      font-family: var(--font-heading);
      font-weight: ${headingWeight};
    }
    .brand-photo {
      filter: var(--photo-filter);
      object-fit: cover;
    }
  </style>
</head>
<body>
  ${bodyContent}
  ${params.extraUnsafeTestTag || ""}
</body>
</html>`;
}

let sharedBrowser: Browser | null = null;

async function getBrowser(): Promise<Browser> {
  if (!sharedBrowser || !sharedBrowser.isConnected()) {
    sharedBrowser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    });
  }
  return sharedBrowser;
}

export async function closeRendererBrowser(): Promise<void> {
  if (sharedBrowser) {
    await sharedBrowser.close();
    sharedBrowser = null;
  }
}

export function isAllowedRendererUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith("data:") || rawUrl.startsWith("about:")) return true;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "fonts.googleapis.com" ||
        parsed.hostname === "fonts.gstatic.com")
    ) {
      return true;
    }
    if (workerEnv.r2PublicBaseUrl) {
      const r2Origin = new URL(workerEnv.r2PublicBaseUrl).origin;
      if (parsed.origin === r2Origin) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export interface RenderedSlideResult {
  slideNumber: number;
  pngBuffer: Buffer;
  blockedUrls: string[];
}

export async function renderCarouselSlides(params: {
  blueprint: CarouselBlueprint;
  brandName: string;
  photoDataUriByAssetId: Record<string, string>;
  logoDataUri?: string | null;
  extraUnsafeTestTagForFirstSlide?: string;
}): Promise<RenderedSlideResult[]> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
    deviceScaleFactor: 1,
  });

  const results: RenderedSlideResult[] = [];
  const allAvailablePhotos = Object.values(params.photoDataUriByAssetId);

  try {
    const page = await context.newPage();
    let currentBlocked: string[] = [];

    await page.route("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (isAllowedRendererUrl(reqUrl)) {
        await route.continue();
      } else {
        currentBlocked.push(reqUrl);
        await route.abort("blockedbyclient");
      }
    });

    const totalSlides = params.blueprint.slides.length;

    for (const slide of params.blueprint.slides) {
      currentBlocked = [];

      // Kumpulkan daftar foto untuk slide ini (multi-foto atau foto tunggal)
      const explicitIds =
        slide.photoAssetIds && slide.photoAssetIds.length > 0
          ? slide.photoAssetIds
          : slide.photoAssetId
            ? [slide.photoAssetId]
            : [];

      const slidePhotoDataUris = explicitIds
        .map((id) => params.photoDataUriByAssetId[id])
        .filter((uri): uri is string => Boolean(uri));

      // Jika slide ai_bespoke memakai {{PHOTO_1}} tapi ID kosong, sediakan foto dari pool proyek
      const effectiveSlidePhotos =
        slidePhotoDataUris.length > 0
          ? slidePhotoDataUris
          : allAvailablePhotos.length > 0
            ? [allAvailablePhotos[(slide.slideNumber - 1) % allAvailablePhotos.length]]
            : [];

      const html = buildSlideFullHtml({
        slide,
        totalSlides,
        tokens: params.blueprint.designTokens,
        photoDataUri: slidePhotoDataUris[0] ?? null,
        slidePhotoDataUris: effectiveSlidePhotos,
        brandName: params.brandName,
        logoDataUri: params.logoDataUri,
        extraUnsafeTestTag:
          slide.slideNumber === 1
            ? params.extraUnsafeTestTagForFirstSlide
            : undefined,
      });

      await page.setContent(html, {
        waitUntil: "domcontentloaded",
        timeout: 15_000,
      });

      await Promise.race([
        page.evaluate(() => document.fonts.ready),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);

      const pngBuffer = await page.screenshot({
        type: "png",
        clip: { x: 0, y: 0, width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
      });

      results.push({
        slideNumber: slide.slideNumber,
        pngBuffer: Buffer.from(pngBuffer),
        blockedUrls: [...currentBlocked],
      });
    }
  } finally {
    await context.close();
  }

  return results;
}
