import { NextResponse } from "next/server";
import { z } from "zod";
import {
  BrandDesignTokensSchema,
  DEFAULT_BRAND_TOKENS,
  extractCanvaDesignId,
} from "@studio/shared";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { enqueueContentJob } from "@/lib/queue";

const CreateBrandKitSchema = z.object({
  name: z.string().min(2).max(80),
  businessDescription: z.string().max(1000).optional().default(""),
  sourceType: z.enum(["manual", "uploaded_gsm"]).default("manual"),
  sourceR2Keys: z.array(z.string()).max(4).optional().default([]),
  logoR2Key: z.string().nullable().optional().default(null),
  canvaReferenceLinks: z.array(z.string()).max(5).optional().default([]),
  designTokens: BrandDesignTokensSchema.optional(),
});

export async function GET() {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr) {
      console.error("[api/brand-kits GET] authErr:", authErr.message);
      return NextResponse.json({ error: authErr.message }, { status: 401 });
    }
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data, error } = await supabase
      .from("brand_kits")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[api/brand-kits GET] dbErr:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ brandKits: data || [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected server error";
    console.error("[api/brand-kits GET] catch:", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const input = CreateBrandKitSchema.parse(await request.json());

    if (input.sourceType === "uploaded_gsm" && input.sourceR2Keys.length === 0) {
      return NextResponse.json(
        { error: "Unggah minimal 1 gambar GSM / Moodboard." },
        { status: 400 }
      );
    }

    const canvaRefIds = Array.from(
      new Set(
        input.canvaReferenceLinks
          .map((link) => extractCanvaDesignId(link))
          .filter((id): id is string => Boolean(id))
      )
    );

    const status = input.sourceType === "uploaded_gsm" ? "extracting" : "ready";
    const { data: kit, error: insertErr } = await supabase
      .from("brand_kits")
      .insert({
        user_id: user.id,
        name: input.name,
        business_description: input.businessDescription,
        source_type: input.sourceType,
        source_r2_keys: input.sourceR2Keys,
        logo_r2_key: input.logoR2Key,
        canva_reference_design_ids: canvaRefIds,
        design_tokens: input.designTokens ?? DEFAULT_BRAND_TOKENS,
        status,
      })
      .select()
      .single();

    if (insertErr || !kit) {
      return NextResponse.json(
        { error: insertErr?.message || "Gagal menyimpan Brand Kit" },
        { status: 500 }
      );
    }

    if (input.sourceType === "uploaded_gsm") {
      const admin = createSupabaseAdminClient();
      const { data: jobRow, error: jobErr } = await admin
        .from("render_jobs")
        .insert({
          user_id: user.id,
          brand_kit_id: kit.id,
          job_type: "extract_gsm",
          status: "queued",
          progress_pct: 5,
          current_step: "Masuk antrean ekstraksi Vision AI...",
          credit_cost: 0,
        })
        .select()
        .single();

      if (jobErr || !jobRow) {
        return NextResponse.json(
          { error: jobErr?.message || "Gagal membuat job ekstraksi GSM" },
          { status: 500 }
        );
      }

      await enqueueContentJob({
        jobType: "extract_gsm",
        renderJobId: jobRow.id,
        userId: user.id,
        brandKitId: kit.id,
      });
    }

    return NextResponse.json({ brandKit: kit }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Permintaan tidak valid";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
