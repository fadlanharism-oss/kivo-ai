import { NextResponse } from "next/server";
import OpenAI from "openai";
import {
  APPROVED_GOOGLE_FONTS,
  BrandDesignTokensSchema,
  BrandKitAutoGenerateInputSchema,
  estimateTokenCostUsd,
} from "@studio/shared";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const input = BrandKitAutoGenerateInputSchema.parse(await request.json());

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "OPENROUTER_API_KEY belum diisi di file .env" },
        { status: 500 }
      );
    }

    const model =
      process.env.OPENROUTER_DIRECTOR_MODEL || "google/gemini-4-hydrogen";

    const openai = new OpenAI({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey,
      defaultHeaders: {
        "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "http://localhost:3000",
        "X-Title": process.env.OPENROUTER_APP_NAME || "Auto-Content Studio",
      },
    });

    const startMs = Date.now();
    const res = await openai.chat.completions.create({
      model,
      temperature: 0.6,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `Anda adalah Brand Identity & Art Director untuk UMKM & Kreator Indonesia.
Rancang Brand Design Tokens & Art Direction DNA JSON yang sangat rapi, modern, dan kontras tinggi untuk Instagram/TikTok.
Aturan:
- Semua warna wajib format HEX #RRGGBB.
- headingFont dan bodyFont WAJIB dipilih dari daftar Google Fonts ini: ${APPROVED_GOOGLE_FONTS.join(", ")}.
- visualStyle: salah satu dari minimal_clean, bold_editorial, warm_organic, modern_tech, playful_pop.
- cornerRadius: salah satu dari sharp, rounded, pill.
- photoTreatment: salah satu dari natural_color, monochrome_bw, duotone_brand, high_contrast_editorial, warm_film.
- logoPlacement: salah satu dari top_center, top_left, bottom_left, bottom_center.
- useEmojis: boolean (default false kecuali brand sangat playful).
- graphicMotifs & layoutGrammar: jelaskan motif grafis SVG dan tata letak khas brand dalam Bahasa Indonesia.
- toneOfVoice dan ctaStyle wajib dalam Bahasa Indonesia natural.
- Kembalikan HANYA JSON valid dengan seluruh field tersebut.`,
        },
        {
          role: "user",
          content: `Nama Brand: ${input.name}
Deskripsi Bisnis: ${input.businessDescription}
Target Audiens: ${input.targetAudience || "Audiens Instagram & TikTok Indonesia"}
Nuansa yang Diinginkan: ${input.preferredVibe || "Bebas, rekomendasikan yang paling menarik & menjual"}`,
        },
      ],
    });

    const elapsedSec = (Date.now() - startMs) / 1000;
    const raw = res.choices[0]?.message?.content || "{}";
    const parsed = BrandDesignTokensSchema.parse(JSON.parse(raw));

    const inputTokens = res.usage?.prompt_tokens ?? 0;
    const outputTokens = res.usage?.completion_tokens ?? 0;
    const estimatedCostUsd = estimateTokenCostUsd(
      model,
      inputTokens,
      outputTokens
    );

    const admin = createSupabaseAdminClient();
    await admin.from("usage_logs").insert({
      user_id: user.id,
      provider: "openrouter",
      model_id: model,
      task_name: "auto_generate_brand_kit",
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      estimated_cost_usd: estimatedCostUsd,
      compute_seconds: Number(elapsedSec.toFixed(3)),
    });

    const { data: kit, error: insertErr } = await supabase
      .from("brand_kits")
      .insert({
        user_id: user.id,
        name: input.name,
        business_description: input.businessDescription,
        source_type: "ai_generated",
        design_tokens: parsed,
        status: "ready",
      })
      .select()
      .single();

    if (insertErr || !kit) {
      return NextResponse.json(
        { error: insertErr?.message || "Gagal menyimpan Brand Kit" },
        { status: 500 }
      );
    }

    return NextResponse.json({ brandKit: kit }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal Auto-Generate Brand Kit";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
