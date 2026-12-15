import { NextResponse } from "next/server";
import JSZip from "jszip";
import {
  CarouselBlueprintSchema,
  sanitizeFilename,
} from "@studio/shared";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { downloadObjectFromR2 } from "@/lib/r2";

function csvCell(val: string): string {
  const safe = (val || "").replace(/"/g, '""');
  return `"${safe}"`;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, title, caption, hashtags, blueprint_json, canva_export_urls")
      .eq("id", id)
      .single();

    if (projErr || !project) {
      return NextResponse.json(
        { error: "Proyek tidak ditemukan" },
        { status: 404 }
      );
    }

    const zip = new JSZip();

    // 1. Jika ada hasil export PNG dari Canva, unduh dan masukkan ke ZIP
    const canvaExports: string[] = Array.isArray(project.canva_export_urls)
      ? project.canva_export_urls
      : [];
    let addedSlides = 0;

    const r2PublicBase = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "");
    for (let i = 0; i < canvaExports.length; i++) {
      const exportUrl = canvaExports[i];
      if (!exportUrl) continue;
      try {
        let buf: Buffer | null = null;
        if (exportUrl.startsWith("/api/media/")) {
          const r2Key = decodeURIComponent(
            exportUrl.slice("/api/media/".length).split("?")[0]
          );
          buf = await downloadObjectFromR2(r2Key);
        } else if (r2PublicBase && exportUrl.startsWith(`${r2PublicBase}/`)) {
          const r2Key = decodeURIComponent(
            exportUrl.slice(r2PublicBase.length + 1).split("?")[0]
          );
          buf = await downloadObjectFromR2(r2Key);
        } else {
          const res = await fetch(exportUrl);
          if (res.ok) {
            buf = Buffer.from(await res.arrayBuffer());
          }
        }
        if (buf) {
          zip.file(
            `canva-slide-${String(i + 1).padStart(2, "0")}.png`,
            buf
          );
          addedSlides++;
        }
      } catch {
        // Lewati URL export yang mungkin sudah kedaluwarsa
      }
    }

    // 2. Fallback: sertakan output_slide lama jika ada, atau foto mentah terkurasi
    const { data: assets } = await supabase
      .from("media_assets")
      .select("r2_key, file_name, role, slide_index")
      .eq("project_id", id)
      .in("role", ["output_slide", "raw_input"])
      .order("slide_index", { ascending: true })
      .order("created_at", { ascending: true });

    if (addedSlides === 0) {
      const outputs = (assets || []).filter((a) => a.role === "output_slide");
      for (const slide of outputs) {
        const buf = await downloadObjectFromR2(slide.r2_key);
        const name =
          slide.file_name ||
          `slide-${String(slide.slide_index || 1).padStart(2, "0")}.png`;
        zip.file(name, buf);
      }
    }

    const rawInputs = (assets || []).filter((a) => a.role === "raw_input");
    for (let i = 0; i < rawInputs.length; i++) {
      try {
        const buf = await downloadObjectFromR2(rawInputs[i].r2_key);
        const ext = rawInputs[i].file_name?.split(".").pop() || "jpg";
        zip.file(
          `raw-photos/${String(i + 1).padStart(2, "0")}-${sanitizeFilename(rawInputs[i].file_name || `photo.${ext}`)}`,
          buf
        );
      } catch {
        // Lewati jika raw file sudah kedaluwarsa
      }
    }

    // 3. Buat file canva-bulk-create.csv & naskah slide lengkap
    const parsedBlueprint = CarouselBlueprintSchema.safeParse(
      project.blueprint_json
    );
    if (parsedBlueprint.success) {
      const bp = parsedBlueprint.data;
      const csvRows = [
        "slide_number,eyebrow,headline,body,cta",
        ...bp.slides.map((s) =>
          [
            String(s.slideNumber),
            csvCell(s.eyebrow || ""),
            csvCell(s.headline),
            csvCell(s.body || ""),
            csvCell(s.ctaLabel || ""),
          ].join(",")
        ),
      ];
      zip.file("canva-bulk-create.csv", csvRows.join("\n"));

      const pal = bp.designTokens.palette;
      zip.file(
        "brand-guideline.txt",
        [
          `Brand Colors:`,
          `- Primary: ${pal.primary}`,
          `- Secondary: ${pal.secondary}`,
          `- Accent: ${pal.accent}`,
          `- Background: ${pal.background}`,
          `- Text Primary: ${pal.textPrimary}`,
          ``,
          `Fonts: ${bp.designTokens.typography.headingFont} / ${bp.designTokens.typography.bodyFont}`,
          `Tone of Voice: ${bp.designTokens.toneOfVoice}`,
        ].join("\n")
      );
    }

    // 4. Caption siap posting
    const fullCaption = [
      project.caption || "",
      "",
      Array.isArray(project.hashtags) ? project.hashtags.join(" ") : "",
    ]
      .join("\n")
      .trim();

    zip.file("caption.txt", fullCaption);

    const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
    const downloadName = `${sanitizeFilename(project.title)}-kivo-pack.zip`;

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${downloadName}"`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal membuat ZIP";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
