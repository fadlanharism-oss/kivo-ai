import { z } from "zod";
import {
  APPROVED_GOOGLE_FONTS,
  BrandDesignTokensSchema,
  CarouselBlueprintSchema,
  CarouselBriefSchema,
  DEFAULT_BRAND_TOKENS,
  type BrandDesignTokens,
  type CarouselBlueprint,
} from "@studio/shared";
import { workerEnv } from "../lib/env.js";
import { getSupabaseAdmin, updateRenderJob } from "../lib/supabase.js";
import { downloadFromR2, prepareImageForVision } from "../lib/r2.js";
import { callOpenRouterJson } from "../lib/openrouter.js";
import {
  copyCanvaDesign,
  createCanvaDesignAndPoll,
  editCanvaDesign,
  getValidCanvaAccessToken,
  listCanvaBrandKits,
  pickBestCarouselSourceDesign,
  readCanvaDesign,
  resolveCanvaReferenceId,
  summarizeCanvaPagesForAi,
  uploadAssetUrlToCanva,
  withCanvaMcpClient,
} from "../lib/canva-mcp.js";

const CanvaEditPlanSchema = z.object({
  designTitle: z.string().min(2).max(120),
  pageEdits: z.array(
    z.object({
      pageIndex: z.number().int().min(1),
      operations: z.array(z.record(z.unknown())).max(25),
    })
  ),
});

const CanvaVisionQaRepairSchema = z.object({
  overallVerdict: z.enum(["clean", "needs_repair"]),
  summary: z.string(),
  pagesNeedingRepair: z
    .array(
      z.object({
        pageIndex: z.number().int().min(1),
        defectsFound: z.array(z.string()).default([]),
        operations: z.array(z.record(z.unknown())).max(15),
      })
    )
    .default([]),
});

const ALLOWED_CANVA_REPAIR_OPS = new Set([
  "delete_element",
  "position_element",
  "resize_element",
  "format_text",
  "replace_text",
  "layer_element",
  "update_fill",
  "insert_fill",
]);

/**
 * Langkah #5 resmi Canva (`Inspect and Repair`):
 * Membaca seluruh thumbnail & koordinat elemen desain hasil `create-design`,
 * mengirimkannya ke Gemini Vision (`google/gemini-3.7-flash`) untuk mendeteksi
 * teks bertumpuk/dobel, teks terpotong foto, kontras buruk, atau logo bukan PNG asli,
 * lalu otomatis memperbaikinya melalui transaksi `edit-design` -> `commit` (maks 2 putaran).
 */
export async function inspectAndRepairCanvaDesignWithVision(params: {
  client: Parameters<typeof readCanvaDesign>[0];
  designId: string;
  renderJobId: string;
  userId: string;
  projectId: string;
  brandName: string;
  logoMediaId: string | null;
  logoPlacement: string;
  uploadedRawPhotos: Array<{ rawId: string; mediaId: string; fileName: string }>;
  slideScriptText: string;
}): Promise<{ finalThumbnailUrl: string | null; repairsApplied: number }> {
  let latestThumbUrl: string | null = null;
  let totalRepairs = 0;

  for (let round = 1; round <= 2; round++) {
    await updateRenderJob(params.renderJobId, {
      progress_pct: round === 1 ? 89 : 95,
      current_step:
        round === 1
          ? "Gemini Vision QA memeriksa semua slide Canva untuk mencegah teks bertumpuk & terpotong..."
          : "Gemini Vision QA memverifikasi ulang hasil perbaikan slide Canva...",
    });

    // Cek jumlah halaman dulu agar kita bisa meminta thumbnail SEMUA halaman (default Canva hanya mengembalikan hal 1!)
    const metaCheck = await readCanvaDesign(params.client, {
      designId: params.designId,
      fields: ["page_metadata"],
    });
    const totalPages = Math.min(
      10,
      Math.max(
        1,
        Array.isArray(metaCheck.page_metadata)
          ? metaCheck.page_metadata.length
          : 1
      )
    );
    const allPageIndices = Array.from({ length: totalPages }, (_, i) => i + 1);

    const readData = await readCanvaDesign(params.client, {
      designId: params.designId,
      openTransaction: true,
      fields: ["page_metadata", "design_content", "thumbnails"],
      pageIndices: allPageIndices,
    });

    const parsed = summarizeCanvaPagesForAi(readData);
    if (parsed.thumbnailUrl) latestThumbUrl = parsed.thumbnailUrl;
    const transactionId = parsed.transactionId;

    if (!transactionId || parsed.pagesSummary.length === 0) {
      break;
    }

    // Unduh thumbnail setiap halaman agar Gemini Vision benar-benar MELIHAT desainnya
    const visionContent: Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    > = [];

    const textLocatorSet = new Set<string>();
    const compactPages = parsed.pagesSummary.slice(0, 10).map((pg) => {
      const relevantEls = pg.elements.filter((el) => {
        if (el.kind === "text") {
          textLocatorSet.add(el.locatorId);
          return true;
        }
        if (el.kind === "image_slot") return true;
        // Sertakan shape kecil di area atas (top < 180) jaga-jaga jika itu ikon logo palsu
        if (el.kind === "shape" && el.box && el.box.top < 180 && el.box.width < 220) {
          return true;
        }
        return false;
      });
      return {
        pageIndex: pg.pageIndex,
        pageId: pg.pageId,
        dimensions: pg.dimensions ?? { width: 1080, height: 1350 },
        elements: relevantEls,
      };
    });

    let loadedImages = 0;
    for (const pg of compactPages) {
      const thumbUrl = parsed.thumbnailsByPage[pg.pageIndex];
      if (!thumbUrl) continue;
      try {
        const res = await fetch(thumbUrl);
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        const img = await prepareImageForVision(buf);
        visionContent.push(
          {
            type: "text",
            text: `=== PREVIEW HALAMAN ${pg.pageIndex} (page_id="${pg.pageId || ""}", ${pg.dimensions.width}x${pg.dimensions.height}) ===\nELEMEN: ${JSON.stringify(pg.elements)}`,
          },
          { type: "image_url", image_url: { url: img.dataUri } }
        );
        loadedImages++;
      } catch {
        // Lewati jika satu thumbnail gagal diunduh
      }
    }

    if (loadedImages === 0) {
      await editCanvaDesign(params.client, {
        transactionId,
        finalize: "cancel",
      }).catch(() => {});
      break;
    }

    visionContent.push({
      type: "text",
      text: `BRAND: "${params.brandName}"
LOGO PNG RESMI USER: ${params.logoMediaId ? `asset_id="${params.logoMediaId}" (posisi ideal: ${params.logoPlacement})` : "(tidak ada logo PNG)"}
FOTO MENTAH ASLI USER:
${params.uploadedRawPhotos.length > 0 ? params.uploadedRawPhotos.map((ph, i) => `- Foto #${i + 1}: asset_id="${ph.mediaId}" (${ph.fileName})`).join("\n") : "(tidak ada foto)"}

NASKAH SEHARUSNYA PER SLIDE:
${params.slideScriptText}`,
    });

    let qaPlan: z.infer<typeof CanvaVisionQaRepairSchema>;
    try {
      qaPlan = await callOpenRouterJson({
        model: workerEnv.models.vision,
        systemPrompt: `Anda adalah Senior Visual QA & Canva Layout Repair Specialist (mengikuti standar Canva "Inspect and Repair").
Tugas Anda: MELIHAT setiap gambar preview halaman carousel Canva di atas dan memperbaiki cacat visual nyata lewat operasi "edit-design".

PERIKSA 5 CACAT KRITIS INI DI SETIAP HALAMAN:
1. TEKS DOBEL / BERTUMPUK (CRITICAL!): Dua blok teks saling menindih di area sama (misal 2 judul berbeda bertumpuk). Solusi: gunakan "delete_element" pada teks duplikat/salah, atau "position_element" + "format_text" (perkecil font_size).
2. TEKS TERPOTONG / MENABRAK FOTO: Judul atau paragraf tertutup foto atau keluar batas kanvas. Solusi: "format_text" (perkecil font_size & line_height), "position_element" (geser top/left agar ada jarak aman minimal 28px), "resize_element" (perkecil foto), atau "layer_element" ("front" untuk teks).
3. KONTRAS TEKS BURUK / TEKS SETENGAH DI ATAS FOTO: Jika teks berada di atas foto gelap (atau setengah di area putih, setengah di atas foto): JANGAN pernah mengganti warna teks menjadi putih jika sebagian teks masih berada di area putih! Solusi terbaik: perkecil "width" teks / "resize_element" & "position_element" foto agar teks dan foto terpisah total di area latar bersih dengan warna gelap kontras (#0F1B2D).
4. LOGO PALSU / TEKS NAMA BRAND PENGGANTI LOGO: Jika LOGO PNG RESMI USER tersedia (asset_id="MAH...") dan di pojok atas halaman Canva malah menggambar ikon huruf/lingkaran palsu atau teks merek biasa yang bukan gambar logo PNG asli: hapus elemen ikon/teks logo palsu tersebut dengan "delete_element" lalu pasang logo asli dengan "insert_fill" (page_id, asset_type:"image", asset_id:"<logoMediaId>", alt_text:"Brand Logo", top:42, left:56, width:220 — JANGAN isi height agar proporsi logo asli tidak gepeng!). Jika logo PNG asli SUDAH terpasang dengan benar di halaman tersebut, JANGAN diubah!
5. FOTO BUKAN FOTO USER: Jika sebuah slide memakai foto AI/stok generik yang jelas bukan salah satu foto user padahal tersedia foto asli, ganti dengan "update_fill" memakai asset_id foto asli user.

FORMAT OPERASI CANVA "edit-design" YANG DIIZINKAN (WAJIB PERSIS!):
- { "type": "delete_element", "locator_id": "<EXACT locatorId>" }
- { "type": "position_element", "locator_id": "<EXACT locatorId>", "top": 120, "left": 60 }
- { "type": "resize_element", "locator_id": "<EXACT locatorId>", "width": 520, "height": 420, "preserve_aspect_ratio": false } (PENTING: untuk elemen kind="text", HANYA kirim "width", JANGAN kirim "height"!)
- { "type": "format_text", "locator_id": "<EXACT locatorId>", "formatting": { "font_size": 44, "line_height": 1.15, "color": "#0F1B2D" } }
- { "type": "replace_text", "locator_id": "<EXACT locatorId>", "text": "..." }
- { "type": "layer_element", "locator_id": "<EXACT locatorId>", "position": "front" }
- { "type": "update_fill", "locator_id": "<EXACT locatorId>", "asset_type": "image", "asset_id": "<EXACT asset_id>", "alt_text": "foto produk" }
- { "type": "insert_fill", "page_id": "<EXACT pageId>", "asset_type": "image", "asset_id": "<EXACT logoMediaId>", "alt_text": "Brand Logo", "top": 42, "left": 56, "width": 220 }

ATURAN KERAS:
- Jika sebuah halaman SUDAH RAPI (tidak ada teks bertumpuk, tidak terpotong, kontras jelas, logo & foto sudah benar), JANGAN masukkan halaman itu ke "pagesNeedingRepair"!
- WAJIB pakai locator_id dan page_id yang PERSIS dari data ELEMEN halaman tersebut.
- Kembalikan HANYA JSON valid:
{
  "overallVerdict": "clean" | "needs_repair",
  "summary": "Ringkasan singkat temuan visual QA",
  "pagesNeedingRepair": [
    { "pageIndex": 1, "defectsFound": ["..."], "operations": [ ... ] }
  ]
}`,
        userContent: visionContent,
        schema: CanvaVisionQaRepairSchema,
        temperature: 0.2,
        context: {
          userId: params.userId,
          projectId: params.projectId,
          renderJobId: params.renderJobId,
          taskName: `canva_vision_qa_round_${round}`,
        },
      });
    } catch (qaErr) {
      console.warn(
        `[canva-qa] Round ${round} Vision QA error:`,
        qaErr instanceof Error ? qaErr.message : qaErr
      );
      await editCanvaDesign(params.client, {
        transactionId,
        finalize: "cancel",
      }).catch(() => {});
      break;
    }

    console.log(
      `[canva-qa] Round ${round}: verdict=${qaPlan.overallVerdict} | pages=${qaPlan.pagesNeedingRepair.length} | ${qaPlan.summary}`
    );

    if (
      qaPlan.overallVerdict === "clean" ||
      qaPlan.pagesNeedingRepair.length === 0
    ) {
      await editCanvaDesign(params.client, {
        transactionId,
        finalize: "cancel",
      }).catch(() => {});
      break;
    }

    await updateRenderJob(params.renderJobId, {
      progress_pct: round === 1 ? 92 : 97,
      current_step: `Memperbaiki otomatis ${qaPlan.pagesNeedingRepair.length} slide di Canva (putaran #${round})...`,
    });

    let appliedInRound = 0;
    for (const pgRepair of qaPlan.pagesNeedingRepair) {
      const safeOps = (pgRepair.operations || [])
        .filter((op) => ALLOWED_CANVA_REPAIR_OPS.has(String(op.type || "")))
        .map((op) => {
          // Pastikan resize_element pada elemen teks tidak pernah mengirim height (aturan schema Canva)
          if (
            op.type === "resize_element" &&
            typeof op.locator_id === "string" &&
            textLocatorSet.has(op.locator_id)
          ) {
            const copy = { ...op };
            delete copy.height;
            delete copy.preserve_aspect_ratio;
            return copy;
          }
          return op;
        });

      if (safeOps.length === 0) continue;

      console.log(
        `[canva-qa] Memperbaiki hal ${pgRepair.pageIndex} (${pgRepair.defectsFound.join("; ")}) -> ${safeOps.length} ops`
      );

      try {
        await editCanvaDesign(params.client, {
          transactionId,
          pageIndex: pgRepair.pageIndex,
          operations: safeOps,
          finalize: "keep_open",
        });
        appliedInRound += safeOps.length;
      } catch (batchErr) {
        console.warn(
          `[canva-qa] Batch hal ${pgRepair.pageIndex} ditolak Canva, coba per-operasi:`,
          batchErr instanceof Error ? batchErr.message : batchErr
        );
        for (const op of safeOps) {
          try {
            await editCanvaDesign(params.client, {
              transactionId,
              pageIndex: pgRepair.pageIndex,
              operations: [op],
              finalize: "keep_open",
            });
            appliedInRound += 1;
          } catch (singleErr) {
            console.warn(
              `[canva-qa] Lewati op ${String(op.type)} hal ${pgRepair.pageIndex}:`,
              singleErr instanceof Error ? singleErr.message : singleErr
            );
          }
        }
      }
    }

    if (appliedInRound > 0) {
      totalRepairs += appliedInRound;
      await editCanvaDesign(params.client, {
        transactionId,
        finalize: "commit",
      }).catch((commitErr) => {
        console.warn(
          "[canva-qa] Commit warning:",
          commitErr instanceof Error ? commitErr.message : commitErr
        );
      });
    } else {
      await editCanvaDesign(params.client, {
        transactionId,
        finalize: "cancel",
      }).catch(() => {});
      break;
    }
  }

  // Ambil thumbnail Cover terbaru setelah semua perbaikan di-commit
  if (totalRepairs > 0) {
    try {
      const afterRead = await readCanvaDesign(params.client, {
        designId: params.designId,
        fields: ["thumbnails"],
        pageIndices: [1],
      });
      const afterParsed = summarizeCanvaPagesForAi(afterRead);
      if (afterParsed.thumbnailUrl) latestThumbUrl = afterParsed.thumbnailUrl;
    } catch {
      // Opsional
    }
  }

  return { finalThumbnailUrl: latestThumbUrl, repairsApplied: totalRepairs };
}

const VisionCatalogSchema = z.object({
  photos: z.array(
    z.object({
      assetId: z.string(),
      summary: z.string(),
      bestRole: z.enum(["cover", "detail", "lifestyle", "proof", "closing"]),
    })
  ),
  referenceStyleNotes: z.string().optional().default(""),
  gsmVisualGrammar: z.string().optional().default(""),
});

const CarouselPlanOutputSchema = z.object({
  conceptTitle: z.string().min(2).max(140),
  designTokens: BrandDesignTokensSchema,
  canvaFormat: z.string().max(80).default("Instagram Post (4:5)"),
  canvaBrief: z.string().min(20).max(4000),
  slides: z
    .array(
      z.object({
        slideNumber: z.number().int().min(1).max(10),
        eyebrow: z.string().max(80).optional().default(""),
        headline: z.string().min(1).max(180),
        highlightWord: z.string().max(60).optional().default(""),
        body: z.string().max(550).optional().default(""),
        bullets: z.array(z.string().max(160)).max(6).optional().default([]),
        photoAssetIds: z.array(z.string()).max(9).optional().default([]),
        ctaLabel: z.string().max(100).optional().default(""),
      })
    )
    .min(3)
    .max(10),
  caption: z.string().min(10).max(2200),
  hashtags: z.array(z.string().min(2).max(50)).max(20).default([]),
});

async function executeCanvaMcpDesignGeneration(params: {
  renderJobId: string;
  userId: string;
  projectId: string;
  blueprint: CarouselBlueprint;
  brandName: string;
  canvaBrandKitId?: string | null;
  canvaReferenceDesignIds?: string[];
  logoPublicUrl?: string | null;
  gsmPublicUrls?: string[];
  rawAssets: Array<{
    id: string;
    public_url: string | null;
    file_name: string | null;
  }>;
  refAssets?: Array<{
    id: string;
    public_url: string | null;
    file_name: string | null;
  }>;
}): Promise<{
  pushed: boolean;
  designId?: string;
  editUrl?: string;
  viewUrl?: string | null;
  thumbnailUrl?: string | null;
  note?: string;
}> {
  const accessToken = await getValidCanvaAccessToken(params.userId);
  if (!accessToken) {
    return {
      pushed: false,
      note: "Akun Canva belum terhubung. Hubungkan Canva di Kivo lalu klik 'Buat Desain di Canva' ($0 token AI).",
    };
  }

  return withCanvaMcpClient(accessToken, async (client) => {
    // 1. Kumpulkan foto mentah yang terpilih di slide (punya public_url HTTPS dari R2)
    const selectedPhotoIds = Array.from(
      new Set(
        params.blueprint.slides.flatMap((s) =>
          s.photoAssetIds && s.photoAssetIds.length > 0
            ? s.photoAssetIds
            : s.photoAssetId
              ? [s.photoAssetId]
              : []
        )
      )
    );

    const assetsToUpload = (
      selectedPhotoIds.length > 0
        ? params.rawAssets.filter((a) => selectedPhotoIds.includes(a.id))
        : params.rawAssets
    )
      .filter((a) => Boolean(a.public_url && a.public_url.startsWith("https://")))
      .slice(0, 6);

    await updateRenderJob(params.renderJobId, {
      progress_pct: 68,
      current_step: `Mengunggah ${assetsToUpload.length} foto asli, logo brand, & acuan GSM ke pustaka Canva kamu...`,
    });

    // 1a. Upload Logo Resmi Brand Kit (jika ada)
    let logoMediaId: string | null = null;
    if (params.logoPublicUrl && params.logoPublicUrl.startsWith("https://")) {
      try {
        logoMediaId = await uploadAssetUrlToCanva(client, {
          url: params.logoPublicUrl,
          name: `${params.brandName}-logo.png`,
        });
      } catch (err) {
        console.warn(
          "[canva-mcp] Lewati upload logo brand:",
          err instanceof Error ? err.message : err
        );
      }
    }

    // 1b. Upload Foto Mentah Asli User (maks 6 agar muat dalam batas 10 references Canva)
    const uploadedRawPhotos: Array<{
      rawId: string;
      mediaId: string;
      fileName: string;
    }> = [];
    const rawIdToCanvaMediaId = new Map<string, string>();
    for (let i = 0; i < assetsToUpload.length; i++) {
      const asset = assetsToUpload[i];
      if (!asset.public_url) continue;
      try {
        const mediaId = await uploadAssetUrlToCanva(client, {
          url: asset.public_url,
          name: asset.file_name || `kivo-photo-${i + 1}.jpg`,
        });
        if (mediaId) {
          uploadedRawPhotos.push({
            rawId: asset.id,
            mediaId,
            fileName: asset.file_name || `foto-${i + 1}.jpg`,
          });
          rawIdToCanvaMediaId.set(asset.id, mediaId);
        }
      } catch (err) {
        console.warn(
          `[canva-mcp] Lewati upload foto ${asset.file_name}:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    // 1c. Upload Gambar Acuan Gaya Visual (1 GSM Moodboard + maks 1-2 contoh carousel user)
    const styleRefCandidates: Array<{ url: string; name: string; label: string }> = [];
    for (let i = 0; i < Math.min(1, (params.gsmPublicUrls || []).length); i++) {
      const u = params.gsmPublicUrls![i];
      if (u && u.startsWith("https://")) {
        styleRefCandidates.push({
          url: u,
          name: `${params.brandName}-gsm-moodboard.png`,
          label: "GSM / Moodboard Resmi Brand",
        });
      }
    }
    const validRefAssets = (params.refAssets || []).filter(
      (a) => Boolean(a.public_url && a.public_url.startsWith("https://"))
    );
    const remainingStyleSlots = Math.max(0, 2 - styleRefCandidates.length);
    for (let i = 0; i < Math.min(remainingStyleSlots + 1, validRefAssets.length); i++) {
      if (styleRefCandidates.length >= 2) break;
      styleRefCandidates.push({
        url: validRefAssets[i].public_url!,
        name: validRefAssets[i].file_name || `style-reference-${i + 1}.png`,
        label: `Contoh Gaya Carousel User #${i + 1}`,
      });
    }

    const uploadedStyleRefs: Array<{ mediaId: string; label: string }> = [];
    for (const ref of styleRefCandidates) {
      try {
        const mediaId = await uploadAssetUrlToCanva(client, {
          url: ref.url,
          name: ref.name,
        });
        if (mediaId) {
          uploadedStyleRefs.push({ mediaId, label: ref.label });
        }
      } catch (err) {
        console.warn(
          `[canva-mcp] Lewati upload acuan gaya ${ref.name}:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    const uploadedMediaIds = uploadedRawPhotos.map((p) => p.mediaId);

    // 2. Cek Brand Kit Canva jika user belum set ID secara manual
    let resolvedBrandKitId = params.canvaBrandKitId || undefined;
    if (!resolvedBrandKitId) {
      const canvaKits = await listCanvaBrandKits(client);
      if (canvaKits.length === 1) {
        resolvedBrandKitId = canvaKits[0].id;
      }
    }

    // 3. Gabungkan Logo + Foto Asli User + Acuan GSM/Style + Contoh Desain Canva (maks 10)
    const references = Array.from(
      new Set(
        [
          ...(logoMediaId ? [logoMediaId] : []),
          ...uploadedMediaIds,
          ...uploadedStyleRefs.map((r) => r.mediaId),
          ...(params.canvaReferenceDesignIds || []),
        ].filter(Boolean)
      )
    ).slice(0, 10);

    // 4. Susun brief akhir untuk Canva create-design (mapping persis foto asli, logo PNG, & GSM!)
    const slideScriptText = params.blueprint.slides
      .map((s, idx) => {
        const parts = [`Slide ${s.slideNumber}:`];
        if (s.eyebrow) parts.push(`[Label: ${s.eyebrow}]`);
        parts.push(`Judul: "${s.headline}"`);
        if (s.body) parts.push(`Isi: "${s.body}"`);
        if (s.bullets && s.bullets.length > 0) {
          parts.push(`Poin: ${s.bullets.map((b) => `- ${b}`).join(" | ")}`);
        }
        if (s.ctaLabel) parts.push(`CTA: "${s.ctaLabel}"`);
        const assignedRawIds =
          s.photoAssetIds && s.photoAssetIds.length > 0
            ? s.photoAssetIds
            : s.photoAssetId
              ? [s.photoAssetId]
              : [];
        const assignedCanvaIds = assignedRawIds
          .map((rid) => rawIdToCanvaMediaId.get(rid))
          .filter((x): x is string => Boolean(x));
        if (assignedCanvaIds.length > 0) {
          parts.push(
            `[WAJIB PAKAI FOTO ASLI USER asset_id: ${assignedCanvaIds.join(", ")}]`
          );
        } else if (uploadedRawPhotos.length > 0) {
          const fallbackPhoto = uploadedRawPhotos[idx % uploadedRawPhotos.length];
          parts.push(
            `[WAJIB PAKAI FOTO ASLI USER asset_id: ${fallbackPhoto.mediaId}]`
          );
        }
        return parts.join(" ");
      })
      .join("\n");

    const dt = params.blueprint.designTokens;
    const p = dt.palette;
    // PENTING: Hanya kirim 1 sumber teks (slideScriptText) — JANGAN kirim canvaBrief yang bisa menggandakan judul/teks!
    const fullCanvaBrief = [
      `Buat desain Instagram Carousel ${params.blueprint.slides.length} halaman (1080×1350 Portrait 4:5) yang RAPI, PROPORSIONAL, SEGAR, dan 100% SETIA pada DNA Brand "${params.brandName}".`,
      logoMediaId
        ? `LOGO RESMI BRAND (WAJIB DIPAKAI): Pasang gambar logo PNG asli "${logoMediaId}" pada posisi ${dt.logoPlacement || "top_left"} di setiap halaman. JANGAN pernah menggambar ikon huruf atau mengetik teks nama brand sebagai pengganti gambar logo PNG ini!`
        : "",
      uploadedRawPhotos.length > 0
        ? `ATURAN FOTO KERAS (WAJIB DIPATUHI): Gunakan HANYA foto asli milik user dari daftar references berikut untuk visual foto konten — JANGAN PERNAH membuat gambar AI palsu atau mengambil stock photo yang tidak relevan:\n${uploadedRawPhotos.map((ph, i) => `- Foto Asli #${i + 1}: asset_id="${ph.mediaId}" (${ph.fileName})`).join("\n")}`
        : "",
      uploadedStyleRefs.length > 0
        ? `ACUAN GAYA VISUAL (GSM & CONTOH DESAIN USER — HANYA INSPIRASI GAYA, BUKAN FOTO KONTEN!): Pelajari bahasa desain, komposisi, hirarki tipografi, porsi warna, dan elemen grafis dari reference berikut:\n${uploadedStyleRefs.map((r) => `- ${r.label}: asset_id="${r.mediaId}"`).join("\n")}\nJANGAN tempelkan gambar GSM/contoh tersebut sebagai foto produk.`
        : "",
      `PALET WARNA GSM WAJIB: Primary ${p.primary}, Secondary ${p.secondary}, Accent ${p.accent}, Background ${p.background}, Surface ${p.surface}, Text ${p.textPrimary}.`,
      `TIPOGRAFI: Heading ${dt.typography.headingFont} (bold/extrabold), Body ${dt.typography.bodyFont}.`,
      `DNA DESAIN GSM: Gaya Visual=${dt.visualStyle}, Sudut=${dt.cornerRadius}, Treatment Foto=${dt.photoTreatment}.`,
      dt.graphicMotifs ? `MOTIF & ELEMEN GRAFIS GSM: ${dt.graphicMotifs}` : "",
      dt.layoutGrammar ? `ATURAN KOMPOSISI & LAYOUT GSM: ${dt.layoutGrammar}` : "",
      `ATURAN ANTI-TABRAKAN (WAJIB!):
- Pada setiap halaman, HANYA tampilkan teks yang tertulis di daftar SLIDE di bawah — JANGAN menambahkan teks/slogan/judul tambahan di luar daftar agar tidak ada teks dobel bertumpuk!
- Sisakan margin tepi dan ruang napas yang lega antara judul, paragraf, logo, dan foto; teks tidak boleh menumpuk di atas foto gelap atau terpotong bingkai.`,
      dt.useEmojis
        ? "Emoji boleh minimal jika pas."
        : "JANGAN gunakan emoji di dalam desain.",
      `NASKAH TUNGGAL PERSIS PER SLIDE (gunakan persis teks & foto asli sesuai asset_id di bawah):\n${slideScriptText}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    await updateRenderJob(params.renderJobId, {
      progress_pct: 76,
      current_step:
        "Canva MCP sedang menciptakan desain carousel baru yang editable...",
    });

    try {
      const result = await createCanvaDesignAndPoll(client, {
        brief: fullCanvaBrief,
        format: "Instagram Post (Portrait)",
        brandKitId: resolvedBrandKitId,
        references,
        onProgress: async (msg) => {
          await updateRenderJob(params.renderJobId, {
            progress_pct: 84,
            current_step: msg,
          });
        },
      });

      // STEP 5 WAJIB CANVA: Visual Inspect & Auto-Repair Loop dengan Gemini 3.7 Flash Vision
      let finalThumbnailUrl = result.thumbnailUrl;
      if (result.designId) {
        try {
          const qaOutcome = await inspectAndRepairCanvaDesignWithVision({
            client,
            designId: result.designId,
            renderJobId: params.renderJobId,
            userId: params.userId,
            projectId: params.projectId,
            brandName: params.brandName,
            logoMediaId,
            logoPlacement: dt.logoPlacement || "top_left",
            uploadedRawPhotos,
            slideScriptText,
          });
          if (qaOutcome.finalThumbnailUrl) {
            finalThumbnailUrl = qaOutcome.finalThumbnailUrl;
          }
        } catch (qaLoopErr) {
          console.warn(
            "[canva-qa] Visual QA loop dilewati karena error:",
            qaLoopErr instanceof Error ? qaLoopErr.message : qaLoopErr
          );
        }
      }

      return {
        pushed: true,
        designId: result.designId,
        editUrl: result.editUrl,
        viewUrl: result.viewUrl,
        thumbnailUrl: finalThumbnailUrl,
      };
    } catch (createErr) {
      const errMsg =
        createErr instanceof Error ? createErr.message : String(createErr);
      console.warn(
        "[canva-mcp] create-design gagal, beralih ke Auto-Fallback (copy-design + edit-design):",
        errMsg
      );

      // =======================================================================
      // AUTO-FALLBACK CERDAS (untuk akun Canva Education / Tim yg blokir create-design)
      // copy-design -> read-design (open_transaction) -> DeepSeek edit plan -> edit-design -> commit
      // =======================================================================
      await updateRenderJob(params.renderJobId, {
        progress_pct: 78,
        current_step:
          "Mode Auto-Fallback Canva aktif: memilih desain acuan & membuat salinan baru...",
      });

      let sourceDesignId: string | null = null;
      let sourcePageCount = 0;

      if (params.canvaReferenceDesignIds && params.canvaReferenceDesignIds.length > 0) {
        sourceDesignId = await resolveCanvaReferenceId(
          client,
          params.canvaReferenceDesignIds[0]
        );
      }

      if (!sourceDesignId) {
        const picked = await pickBestCarouselSourceDesign(client, {
          brandName: params.brandName,
          desiredSlides: params.blueprint.slides.length,
        });
        if (picked) {
          sourceDesignId = picked.designId;
          sourcePageCount = picked.pageCount;
        }
      }

      if (!sourceDesignId) {
        throw new Error(
          `create-design dibatasi admin tim (${errMsg}), dan tidak ada desain lama di akun Canva kamu untuk dijadikan acuan Auto-Fallback. Buat 1 desain acuan 1080×1350 di Canva atau tempel link desain Canva di Brand Kit.`
        );
      }

      // 1. Duplikat desain acuan (pertahankan halaman 1 cover, isi tengah, dan halaman terakhir CTA!)
      const desiredCount = params.blueprint.slides.length;
      const pageNumbers =
        sourcePageCount > desiredCount && desiredCount >= 2
          ? [
              ...Array.from({ length: desiredCount - 1 }, (_, i) => i + 1),
              sourcePageCount,
            ]
          : undefined;

      const copied = await copyCanvaDesign(client, {
        designId: sourceDesignId,
        pageNumbers,
      });

      await updateRenderJob(params.renderJobId, {
        progress_pct: 82,
        current_step:
          "Membaca struktur elemen & membuka transaksi edit di Canva...",
      });

      // 2. Baca struktur elemen & buka transaksi edit
      const readData = await readCanvaDesign(client, {
        designId: copied.designId,
        openTransaction: true,
        fields: [
          "design_metadata",
          "page_metadata",
          "design_content",
          "thumbnails",
        ],
      });

      const parsedRead = summarizeCanvaPagesForAi(readData);
      const transactionId = parsedRead.transactionId;
      let finalThumbUrl = parsedRead.thumbnailUrl;

      // Filter hanya elemen teks & slot foto agar kontras warna/background asli desain Canva 100% terjaga & hemat token
      const editablePagesSummary = parsedRead.pagesSummary
        .slice(0, 10)
        .map((pg) => ({
          pageIndex: pg.pageIndex,
          elements: pg.elements.filter(
            (el) => el.kind === "text" || el.kind === "image_slot"
          ),
        }))
        .filter((pg) => pg.elements.length > 0);

      if (transactionId && editablePagesSummary.length > 0) {
        await updateRenderJob(params.renderJobId, {
          progress_pct: 86,
          current_step:
            "AI Creative Director (Gemini 4 Hydrogen) merancang pengisian teks & foto baru ke dalam desain Canva...",
        });

        // 3. Minta DeepSeek V4 Pro menyusun operasi edit-design yang presisi & menjaga kontras asli
        const editPlan = await callOpenRouterJson({
          model: workerEnv.models.director,
          systemPrompt: `Anda adalah Senior AI Canva Designer yang mengoperasikan tool resmi Canva MCP "edit-design".
Tugas Anda: mengisi salinan desain Canva dengan NASKAH BARU & FOTO MENTAH BARU user tanpa merusak warna latar/kontras desain asli.

Aturan ketat format operasi Canva "edit-design":
1. HANYA boleh memakai 3 tipe operasi berikut (JANGAN pernah memakai recolor_element agar kontras teks dan background tetap terbaca sempurna!):
   - { "type": "update_title", "title": "..." } (taruh sekali di halaman 1)
   - { "type": "replace_text", "locator_id": "<EXACT locatorId elemen kind='text'>", "text": "..." }
   - { "type": "update_fill", "locator_id": "<EXACT locatorId elemen kind='image_slot'>", "asset_type": "image", "asset_id": "<EXACT asset_id foto mentah>", "alt_text": "foto konten" }
2. WAJIB pakai locator_id yang PERSIS tercantum pada halaman tersebut! Jangan pernah mengarang locator_id!
3. Pahami koordinat "box" (top, left, width, height) dan panjang "text" lama (ATURAN ANTI-OVERFLOW):
   - Elemen text dengan teks asli pendek (<= 35 karakter — menandakan ukuran font sangat besar seperti judul cover) WAJIB diisi teks ringkas maksimal ~1.3× panjang teks aslinya (maks ~40 karakter) agar TIDAK PERNAH meluber keluar bingkai atau menabrak logo!
   - Elemen text paragraf / deskripsi yang teks aslinya panjang → ganti dengan BODY / poin slide yang padat, selaras panjangnya dengan teks asli.
   - Jangan ubah elemen logo brand, handle @instagram, atau watermark kecil!
   - Elemen nomor halaman / badge angka ("01", "02", "TIPS") → sesuaikan seperlunya (atau biarkan bila sudah cocok).
   - Elemen kind="image_slot" (khusus frame foto besar, BUKAN ikon kecil width<120) → ganti dengan asset_id dari daftar FOTO MENTAH BARU (distribusikan merata agar foto bervariasi antar halaman jika ada >1 foto).
4. Kembalikan HANYA JSON valid:
{
  "designTitle": "...",
  "pageEdits": [
    { "pageIndex": 1, "operations": [ ... ] }
  ]
}`,
          userContent: `JUDUL PROYEK BARU: ${params.blueprint.conceptTitle}
BRAND: "${params.brandName}"

FOTO MENTAH BARU YANG SUDAH DIUPLOAD KE CANVA (asset_id):
${uploadedMediaIds.length > 0 ? uploadedMediaIds.map((id, i) => `- Foto #${i + 1}: "${id}"`).join("\n") : "(Tidak ada foto baru diupload)"}

NASKAH BARU PER SLIDE:
${slideScriptText}

ELEMEN TEKS & SLOT FOTO DESAIN CANVA (per halaman):
${JSON.stringify(editablePagesSummary)}`,
          schema: CanvaEditPlanSchema,
          temperature: 0.35,
          context: {
            userId: params.userId,
            projectId: params.projectId,
            renderJobId: params.renderJobId,
            taskName: "canva_fallback_edit_plan",
          },
        });

        await updateRenderJob(params.renderJobId, {
          progress_pct: 92,
          current_step:
            "Menerapkan teks & foto baru langsung ke halaman desain Canva...",
        });

        // 4. Eksekusi edit-design per halaman (keep_open), tolak recolor_element secara defensif
        let appliedAny = false;
        const allowedOpTypes = new Set([
          "update_title",
          "replace_text",
          "update_fill",
        ]);
        for (const pageEdit of editPlan.pageEdits) {
          const safeOps = (pageEdit.operations || []).filter((op) =>
            allowedOpTypes.has(String(op.type || ""))
          );
          if (safeOps.length === 0) continue;
          try {
            await editCanvaDesign(client, {
              transactionId,
              pageIndex: pageEdit.pageIndex,
              operations: safeOps,
              finalize: "keep_open",
            });
            appliedAny = true;
          } catch (pageErr) {
            console.warn(
              `[canva-fallback] Batch halaman ${pageEdit.pageIndex} gagal, coba per-operasi:`,
              pageErr instanceof Error ? pageErr.message : pageErr
            );
            // Coba satu per satu agar operasi yang valid tetap masuk
            for (const op of safeOps) {
              try {
                await editCanvaDesign(client, {
                  transactionId,
                  pageIndex: pageEdit.pageIndex,
                  operations: [op],
                  finalize: "keep_open",
                });
                appliedAny = true;
              } catch {
                // Lewati 1 operasi yang tidak cocok tipe elemennya
              }
            }
          }
        }

        // 5. Commit transaksi permanen di Canva
        try {
          await editCanvaDesign(client, {
            transactionId,
            finalize: appliedAny ? "commit" : "cancel",
          });
        } catch (commitErr) {
          console.warn(
            "[canva-fallback] Commit warning:",
            commitErr instanceof Error ? commitErr.message : commitErr
          );
        }
      }

      // 6. Jalankan Gemini 3.7 Flash Visual Inspect & Auto-Repair Loop juga pada hasil Auto-Fallback!
      try {
        const qaOutcome = await inspectAndRepairCanvaDesignWithVision({
          client,
          designId: copied.designId,
          renderJobId: params.renderJobId,
          userId: params.userId,
          projectId: params.projectId,
          brandName: params.brandName,
          logoMediaId,
          logoPlacement: dt.logoPlacement || "top_left",
          uploadedRawPhotos,
          slideScriptText,
        });
        if (qaOutcome.finalThumbnailUrl) {
          finalThumbUrl = qaOutcome.finalThumbnailUrl;
        }
      } catch (qaErr) {
        console.warn(
          "[canva-fallback] Visual QA loop dilewati:",
          qaErr instanceof Error ? qaErr.message : qaErr
        );
      }

      const fallbackReason = errMsg.toLowerCase().includes("quota_exceeded")
        ? "kuota harian create-design AI di akun Canva Gratis kamu sedang penuh"
        : "tool create-design dibatasi oleh admin tim Canva kamu";

      return {
        pushed: true,
        designId: copied.designId,
        editUrl: copied.editUrl,
        viewUrl: null,
        thumbnailUrl: finalThumbUrl,
        note: `Desain dibuat melalui Auto-Fallback Canva (Copy + Edit AI + Gemini Vision QA otomatis) karena ${fallbackReason}. Klik "Buka & Edit Langsung di Canva" untuk memoles detail akhir!`,
      };
    }
  });
}

export async function processGenerateCarouselJob(params: {
  renderJobId: string;
  userId: string;
  projectId: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { renderJobId, userId, projectId } = params;

  await updateRenderJob(renderJobId, {
    status: "processing",
    progress_pct: 10,
    current_step: "Memuat brief, Brand Kit GSM, dan foto mentah...",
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
    throw new Error("Proyek tidak ditemukan");
  }

  const brief = CarouselBriefSchema.parse(project.brief);

  let brandName = project.title;
  let brandTokens: BrandDesignTokens | null = null;
  let gsmSourceKeys: string[] = [];
  let logoR2Key: string | null = null;
  let canvaBrandKitId: string | null = null;
  let canvaReferenceDesignIds: string[] = [];

  if (project.brand_kit_id) {
    const { data: kit } = await supabase
      .from("brand_kits")
      .select("*")
      .eq("id", project.brand_kit_id)
      .single();
    if (kit) {
      brandName = kit.name;
      gsmSourceKeys = Array.isArray(kit.source_r2_keys) ? kit.source_r2_keys : [];
      logoR2Key = kit.logo_r2_key ?? null;
      canvaBrandKitId = kit.canva_brand_kit_id ?? null;
      canvaReferenceDesignIds = Array.isArray(kit.canva_reference_design_ids)
        ? kit.canva_reference_design_ids
        : [];
      const parsedTokens = BrandDesignTokensSchema.safeParse(kit.design_tokens);
      if (parsedTokens.success) {
        brandTokens = parsedTokens.data;
      }
    }
  }

  const { data: assets } = await supabase
    .from("media_assets")
    .select("*")
    .eq("project_id", projectId)
    .in("role", ["raw_input", "reference"])
    .order("created_at", { ascending: true });

  const rawAssets = (assets || []).filter((a) => a.role === "raw_input");
  const refAssets = (assets || []).filter((a) => a.role === "reference");
  const validRawIds = new Set(rawAssets.map((a) => a.id));

  const visionContent: Array<
    { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
  > = [];

  for (const asset of rawAssets.slice(0, 10)) {
    const buf = await downloadFromR2(asset.r2_key);
    const visionImg = await prepareImageForVision(buf);
    visionContent.push(
      {
        type: "text",
        text: `FOTO MENTAH ID="${asset.id}" (orientasi: ${visionImg.aspectRatio}):`,
      },
      { type: "image_url", image_url: { url: visionImg.dataUri } }
    );
  }

  for (const gsmKey of gsmSourceKeys.slice(0, 2)) {
    try {
      const buf = await downloadFromR2(gsmKey);
      const visionImg = await prepareImageForVision(buf);
      visionContent.push(
        {
          type: "text",
          text: `GSM / MOODBOARD RESMI BRAND "${brandName}" (jadikan acuan arah seni, bukan template kaku):`,
        },
        { type: "image_url", image_url: { url: visionImg.dataUri } }
      );
    } catch {
      // Abaikan jika file GSM tidak ditemukan
    }
  }

  for (const ref of refAssets.slice(0, 3)) {
    const buf = await downloadFromR2(ref.r2_key);
    const visionImg = await prepareImageForVision(buf);
    visionContent.push(
      { type: "text", text: `REFERENSI VISUAL (${ref.file_name || "ref"}):` },
      { type: "image_url", image_url: { url: visionImg.dataUri } }
    );
  }

  // STEP 2: Vision AI (DeepSeek V4.1 Flash) kurasi foto & pahami GSM
  let photoCatalogSummary =
    "User tidak mengunggah foto mentah; Canva AI akan membuat desain editorial berbasis tipografi & ilustrasi/grafis.";
  let referenceNotes = "";
  let gsmVisualGrammar = "";

  if (visionContent.length > 0) {
    await updateRenderJob(renderJobId, {
      progress_pct: 30,
      current_step:
        "Vision AI (Gemini 3.7 Flash) mengkurasi foto mentah & mempelajari GSM...",
    });

    const visionResult = await callOpenRouterJson({
      model: workerEnv.models.vision,
      systemPrompt: `Anda adalah Creative Director visual untuk Instagram & TikTok.
1. Deskripsikan setiap FOTO MENTAH secara ringkas dan tentukan peran terbaiknya (cover/detail/lifestyle/proof/closing).
2. Jika ada gambar GSM/Moodboard, rangkum DNA visualnya ke "gsmVisualGrammar" (warna, atmosfer, treatment foto, gaya grafis, karakter tipografi) sebagai ACUAN KREATIF untuk desain baru.
3. Jika ada REFERENSI VISUAL, rangkum ritme & mood-nya ke "referenceStyleNotes".
Kembalikan HANYA JSON: { "photos": [{ "assetId", "summary", "bestRole" }], "gsmVisualGrammar", "referenceStyleNotes" }.`,
      userContent: visionContent,
      schema: VisionCatalogSchema,
      temperature: 0.3,
      context: {
        userId,
        projectId,
        renderJobId,
        taskName: "carousel_vision_curation",
      },
    });

    photoCatalogSummary =
      visionResult.photos.length > 0
        ? visionResult.photos
            .map((p) => `- ID "${p.assetId}" [${p.bestRole}]: ${p.summary}`)
            .join("\n")
        : photoCatalogSummary;
    referenceNotes = visionResult.referenceStyleNotes || "";
    gsmVisualGrammar = visionResult.gsmVisualGrammar || "";
  }

  // STEP 3: Director AI (DeepSeek V4 Pro) menyusun Konsep Segar, Copywriting, & Canva Brief (~5-10 detik!)
  await updateRenderJob(renderJobId, {
    progress_pct: 52,
    current_step:
      "AI Creative Director (Gemini 4 Hydrogen) menyusun konsep kreatif, naskah slide, & caption...",
  });

  const langInstruction =
    brief.outputLanguage === "id"
      ? "Gunakan Bahasa Indonesia yang SANGAT natural, tajam, editorial, dan luwes khas kreator/brand Indonesia."
      : "Use crisp, engaging natural English tailored for Instagram & TikTok.";

  const emojiRule =
    brandTokens && !brandTokens.useEmojis
      ? "JANGAN gunakan emoji di dalam naskah slide (eyebrow/headline/body/bullets)."
      : "Gunakan emoji secukupnya hanya jika cocok dengan brand.";

  const brandInstruction = brandTokens
    ? `WAJIB gunakan persis Brand Design Tokens ini di field designTokens:\n${JSON.stringify(brandTokens)}`
    : `User belum punya Brand Kit. Rancang field designTokens yang estetik, segar, dan cocok dengan industri brief. Pilih font dari: ${APPROVED_GOOGLE_FONTS.join(", ")}. Contoh struktur: ${JSON.stringify(DEFAULT_BRAND_TOKENS)}`;

  const directorSystemPrompt = `Anda adalah Senior Creative Director & Copywriter untuk platform Kivo yang terintegrasi dengan Canva AI.
Tugas Anda: merancang konsep Carousel Instagram yang SEGAR & BERBEDA (bukan template kaku), naskah tiap slide, arahan kreatif "canvaBrief" untuk Canva create-design, serta caption siap posting.

Aturan ketat:
1. ${langInstruction}
2. ${emojiRule}
3. Buat tepat ${brief.slideCount} slide (slideNumber 1 sampai ${brief.slideCount}) dengan alur cerita memikat (Slide 1 hook kuat → isi bernilai → Slide terakhir CTA jelas).
4. Tulis "canvaBrief" (2–4 paragraf padat dalam bahasa desain profesional) yang menjelaskan atmosfer visual segar, variasi komposisi tiap halaman (kolase, split editorial, color-block, tipografi statement), cara memadukan foto user, serta prinsip GSM brand.
5. "canvaFormat": gunakan "Instagram Post (4:5)" atau format portrait Instagram.
6. Untuk "photoAssetIds": HANYA pakai ID dari KATALOG FOTO MENTAH di bawah.
7. ${brandInstruction}
8. Tulis caption Instagram/TikTok siap posting + 5–10 hashtags relevan.
9. Kembalikan HANYA JSON valid:
{
  "conceptTitle": "...",
  "designTokens": { ... },
  "canvaFormat": "Instagram Post (4:5)",
  "canvaBrief": "...",
  "slides": [
    {
      "slideNumber": 1,
      "eyebrow": "...",
      "headline": "...",
      "highlightWord": "...",
      "body": "...",
      "bullets": [],
      "photoAssetIds": ["id-foto"],
      "ctaLabel": "..."
    }
  ],
  "caption": "...",
  "hashtags": ["#..."]
}`;

  const directorUserPrompt = `BRIEF KONTEN:
- Brand: ${brandName}
- Judul Proyek: ${project.title}
- Topik / Pesan Utama: ${brief.topic}
- Target Audiens: ${brief.targetAudience}
- Tujuan Konten: ${brief.goal}
- Jumlah Slide: ${brief.slideCount}
- CTA: ${brief.ctaText || "(buatkan CTA kuat sesuai brand)"}
- Catatan Tambahan: ${brief.additionalNotes || "-"}

KATALOG FOTO MENTAH:
${photoCatalogSummary}

DNA VISUAL GSM BRAND (ACUAN KREATIF):
${gsmVisualGrammar || brandTokens?.layoutGrammar || "Desain editorial modern, segar, dan seimbang."}

REFERENSI TAMBAHAN:
${referenceNotes || "-"}`;

  const plan = await callOpenRouterJson({
    model: workerEnv.models.director,
    systemPrompt: directorSystemPrompt,
    userContent: directorUserPrompt,
    schema: CarouselPlanOutputSchema,
    temperature: 0.7,
    context: {
      userId,
      projectId,
      renderJobId,
      taskName: "carousel_canva_creative_plan",
    },
  });

  const blueprint: CarouselBlueprint = CarouselBlueprintSchema.parse({
    conceptTitle: plan.conceptTitle,
    designTokens: brandTokens ?? plan.designTokens,
    canvaBrief: plan.canvaBrief,
    canvaFormat: plan.canvaFormat,
    slides: plan.slides.map((s, idx) => {
      const validIds = (s.photoAssetIds || []).filter((id) =>
        validRawIds.has(id)
      );
      return {
        slideNumber: idx + 1,
        layout: "ai_bespoke" as const,
        eyebrow: s.eyebrow || "",
        headline: s.headline,
        highlightWord: s.highlightWord || "",
        body: s.body || "",
        bullets: s.bullets || [],
        photoAssetId: validIds[0] ?? null,
        photoAssetIds: validIds,
        iconName: "sparkles" as const,
        ctaLabel: s.ctaLabel || "",
        customHtml: "",
      };
    }),
    caption: plan.caption,
    hashtags: plan.hashtags,
  });

  // Simpan blueprint dulu sebelum memanggil Canva MCP (jadi walau Canva belum terhubung, naskah & caption tetap aman!)
  await supabase
    .from("projects")
    .update({
      blueprint_json: blueprint,
      caption: blueprint.caption,
      hashtags: blueprint.hashtags,
      status: "rendering",
    })
    .eq("id", projectId);

  // STEP 4: Jalankan Canva MCP (upload-asset-from-url -> create-design -> polling)
  let canvaOutcome: Awaited<ReturnType<typeof executeCanvaMcpDesignGeneration>> = {
    pushed: false,
  };
  let canvaWarning: string | null = null;

  const logoPublicUrl =
    logoR2Key && workerEnv.r2PublicBaseUrl
      ? `${workerEnv.r2PublicBaseUrl}/${logoR2Key}`
      : null;
  const gsmPublicUrls = workerEnv.r2PublicBaseUrl
    ? gsmSourceKeys.map((k) => `${workerEnv.r2PublicBaseUrl}/${k}`)
    : [];

  try {
    canvaOutcome = await executeCanvaMcpDesignGeneration({
      renderJobId,
      userId,
      projectId,
      blueprint,
      brandName,
      canvaBrandKitId,
      canvaReferenceDesignIds,
      logoPublicUrl,
      gsmPublicUrls,
      rawAssets,
      refAssets,
    });
  } catch (err) {
    canvaWarning =
      err instanceof Error
        ? `Canva MCP belum berhasil membuat desain otomatis (${err.message}). Naskah & caption tetap tersimpan — coba klik "Buat di Canva" lagi setelah cek koneksi Canva.`
        : "Gagal terhubung ke Canva MCP.";
    console.error("[canva-mcp] Error:", err);
  }

  await supabase
    .from("projects")
    .update({
      canva_design_id: canvaOutcome.designId ?? null,
      canva_edit_url: canvaOutcome.editUrl ?? null,
      canva_view_url: canvaOutcome.viewUrl ?? null,
      canva_thumbnail_url: canvaOutcome.thumbnailUrl ?? null,
      status: "ready",
      error_message: canvaWarning ?? canvaOutcome.note ?? null,
    })
    .eq("id", projectId);

  await updateRenderJob(renderJobId, {
    status: "completed",
    progress_pct: 100,
    current_step: canvaOutcome.pushed
      ? "Desain kreatif baru siap diedit langsung di Canva!"
      : "Creative Pack & Caption siap! Hubungkan Canva untuk generate desain otomatis.",
    finished_at: new Date().toISOString(),
  });
}

/**
 * Push / Buat variasi desain baru di Canva MCP menggunakan blueprint yang sudah ada ($0 biaya AI!).
 */
export async function processPushToCanvaJob(params: {
  renderJobId: string;
  userId: string;
  projectId: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { renderJobId, userId, projectId } = params;

  await updateRenderJob(renderJobId, {
    status: "processing",
    progress_pct: 20,
    current_step: "Menyiapkan blueprint & koneksi Canva MCP ($0 token AI)...",
    started_at: new Date().toISOString(),
  });

  const { data: project, error } = await supabase
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .eq("user_id", userId)
    .single();

  if (error || !project || !project.blueprint_json) {
    throw new Error("Blueprint proyek tidak ditemukan");
  }

  const blueprint = CarouselBlueprintSchema.parse(project.blueprint_json);

  let brandName = project.title;
  let canvaBrandKitId: string | null = null;
  let canvaReferenceDesignIds: string[] = [];
  let logoPublicUrl: string | null = null;
  let gsmPublicUrls: string[] = [];

  if (project.brand_kit_id) {
    const { data: kit } = await supabase
      .from("brand_kits")
      .select(
        "name, logo_r2_key, source_r2_keys, canva_brand_kit_id, canva_reference_design_ids"
      )
      .eq("id", project.brand_kit_id)
      .single();
    if (kit) {
      brandName = kit.name;
      canvaBrandKitId = kit.canva_brand_kit_id ?? null;
      canvaReferenceDesignIds = Array.isArray(kit.canva_reference_design_ids)
        ? kit.canva_reference_design_ids
        : [];
      if (kit.logo_r2_key && workerEnv.r2PublicBaseUrl) {
        logoPublicUrl = `${workerEnv.r2PublicBaseUrl}/${kit.logo_r2_key}`;
      }
      if (Array.isArray(kit.source_r2_keys) && workerEnv.r2PublicBaseUrl) {
        gsmPublicUrls = kit.source_r2_keys.map(
          (k: string) => `${workerEnv.r2PublicBaseUrl}/${k}`
        );
      }
    }
  }

  const { data: allAssets } = await supabase
    .from("media_assets")
    .select("id, role, public_url, file_name")
    .eq("project_id", projectId)
    .in("role", ["raw_input", "reference"]);

  const rawAssets = (allAssets || []).filter((a) => a.role === "raw_input");
  const refAssets = (allAssets || []).filter((a) => a.role === "reference");

  const outcome = await executeCanvaMcpDesignGeneration({
    renderJobId,
    userId,
    projectId,
    blueprint,
    brandName,
    canvaBrandKitId,
    canvaReferenceDesignIds,
    logoPublicUrl,
    gsmPublicUrls,
    rawAssets,
    refAssets,
  });

  if (!outcome.pushed) {
    throw new Error(
      outcome.note || "Akun Canva belum terhubung. Hubungkan Canva terlebih dahulu."
    );
  }

  await supabase
    .from("projects")
    .update({
      canva_design_id: outcome.designId ?? null,
      canva_edit_url: outcome.editUrl ?? null,
      canva_view_url: outcome.viewUrl ?? null,
      canva_thumbnail_url: outcome.thumbnailUrl ?? null,
      status: "ready",
      error_message: outcome.note ?? null,
    })
    .eq("id", projectId);

  await updateRenderJob(renderJobId, {
    status: "completed",
    progress_pct: 100,
    current_step: "Desain baru berhasil dibuat di akun Canva kamu!",
    finished_at: new Date().toISOString(),
  });
}

// Kompatibilitas job lama `rerender_carousel` -> diarahkan ke `processPushToCanvaJob`
export const processRerenderCarouselJob = processPushToCanvaJob;
