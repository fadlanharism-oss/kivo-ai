import {
  APPROVED_GOOGLE_FONTS,
  BrandDesignTokensSchema,
} from "@studio/shared";
import { workerEnv } from "../lib/env.js";
import { getSupabaseAdmin, updateRenderJob } from "../lib/supabase.js";
import { downloadFromR2, prepareImageForVision } from "../lib/r2.js";
import { callOpenRouterJson } from "../lib/openrouter.js";

export async function processExtractGsmJob(params: {
  renderJobId: string;
  userId: string;
  brandKitId: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { renderJobId, userId, brandKitId } = params;

  await updateRenderJob(renderJobId, {
    status: "processing",
    progress_pct: 15,
    current_step: "Mengunduh gambar GSM / Moodboard dari storage...",
    started_at: new Date().toISOString(),
  });

  const { data: brandKit, error: kitErr } = await supabase
    .from("brand_kits")
    .select("*")
    .eq("id", brandKitId)
    .eq("user_id", userId)
    .single();

  if (kitErr || !brandKit) {
    throw new Error("Brand Kit tidak ditemukan");
  }

  const sourceKeys: string[] = Array.isArray(brandKit.source_r2_keys)
    ? brandKit.source_r2_keys
    : [];
  if (sourceKeys.length === 0) {
    throw new Error("Tidak ada file GSM/Moodboard yang diunggah untuk diekstrak");
  }

  // Maksimal 4 gambar moodboard agar hemat token Vision
  const visionImages: Array<{ type: "image_url"; image_url: { url: string } }> =
    [];
  for (const key of sourceKeys.slice(0, 4)) {
    const rawBuf = await downloadFromR2(key);
    const prepared = await prepareImageForVision(rawBuf);
    visionImages.push({
      type: "image_url",
      image_url: { url: prepared.dataUri },
    });
  }

  await updateRenderJob(renderJobId, {
    progress_pct: 55,
    current_step: "Menganalisis palet warna, tipografi, & gaya visual dengan Vision AI...",
  });

  const systemPrompt = `Anda adalah Senior Brand Identity & Art Director profesional.
Tugas Anda: bedah secara mendalam gambar GSM / Moodboard / contoh feed yang diberikan lalu ekstrak menjadi Brand Design Tokens & Art Direction DNA JSON agar seluruh desain carousel nanti BENAR-BENAR terasa dibuat oleh desainer in-house brand tersebut.

Aturan ketat:
1. Semua warna wajib HEX 6 digit valid (#RRGGBB) yang diambil langsung dari warna dominan, latar, dan aksen di GSM (jangan pakai warna default generik!).
2. Pilih headingFont dan bodyFont HANYA dari daftar Google Fonts berikut yang paling mirip dengan karakter tipografi GSM: ${APPROVED_GOOGLE_FONTS.join(", ")}.
3. visualStyle wajib salah satu dari: minimal_clean, bold_editorial, warm_organic, modern_tech, playful_pop.
4. cornerRadius wajib salah satu dari: sharp (sudut tajam/editorial/geometris), rounded, pill.
5. photoTreatment wajib salah satu dari: natural_color, monochrome_bw, duotone_brand, high_contrast_editorial, warm_film — sesuaikan dengan perlakuan foto yang tampak pada GSM/moodboard.
6. logoPlacement wajib salah satu dari: top_center, top_left, bottom_left, bottom_center.
7. useEmojis: boolean (false jika GSM bergaya editorial/serius/modern/elegan/geometris; true hanya jika GSM sangat santai/playful).
8. graphicMotifs (maks 280 karakter): jelaskan elemen grafis khas GSM (misal: blok geometris tajam, gradasi titik halftone, garis horizontal tipis, bingkai kotak tegas, atau lengkungan organik).
9. layoutGrammar (maks 550 karakter): jelaskan cara komposisi desain pada GSM ini (gaya cover, gaya kolom teks, apakah memakai kolase multi-foto / split / grid, posisi & gaya nomor slide seperti "01" minimalis di kanan bawah, serta keseimbangan ruang kosong).
10. Tulis toneOfVoice dan ctaStyle dalam Bahasa Indonesia yang natural sesuai karakter brand.
11. Kembalikan HANYA JSON valid dengan struktur:
{
  "palette": { "primary", "secondary", "accent", "background", "surface", "textPrimary", "textMuted" },
  "typography": { "headingFont", "bodyFont", "headingWeight" },
  "visualStyle", "cornerRadius", "photoTreatment", "logoPlacement", "useEmojis",
  "graphicMotifs", "layoutGrammar", "toneOfVoice", "ctaStyle"
}.`;

  const tokens = await callOpenRouterJson({
    model: workerEnv.models.gsmVision,
    systemPrompt,
    userContent: [
      {
        type: "text",
        text: `Nama Brand: ${brandKit.name}\nDeskripsi Bisnis: ${brandKit.business_description || "Tidak diisi"}\nEkstrak design tokens dari gambar moodboard/GSM berikut:`,
      },
      ...visionImages,
    ],
    schema: BrandDesignTokensSchema,
    temperature: 0.3,
    context: {
      userId,
      renderJobId,
      taskName: "extract_gsm_vision",
    },
  });

  await supabase
    .from("brand_kits")
    .update({
      design_tokens: tokens,
      status: "ready",
      error_message: null,
    })
    .eq("id", brandKitId);

  await updateRenderJob(renderJobId, {
    status: "completed",
    progress_pct: 100,
    current_step: "Brand Kit berhasil diekstrak!",
    finished_at: new Date().toISOString(),
  });
}
