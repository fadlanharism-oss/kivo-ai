import { NextResponse } from "next/server";
import { z } from "zod";
import {
  BrandDesignTokensSchema,
  extractCanvaDesignId,
} from "@studio/shared";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PatchBrandKitSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  businessDescription: z.string().max(1000).optional(),
  logoR2Key: z.string().nullable().optional(),
  canvaReferenceLinks: z.array(z.string()).max(5).optional(),
  designTokens: BrandDesignTokensSchema.optional(),
});

export async function PATCH(
  request: Request,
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

    const body = PatchBrandKitSchema.parse(await request.json());
    const updatePayload: Record<string, unknown> = {};
    if (body.name !== undefined) updatePayload.name = body.name;
    if (body.businessDescription !== undefined)
      updatePayload.business_description = body.businessDescription;
    if (body.logoR2Key !== undefined) updatePayload.logo_r2_key = body.logoR2Key;
    if (body.canvaReferenceLinks !== undefined) {
      updatePayload.canva_reference_design_ids = Array.from(
        new Set(
          body.canvaReferenceLinks
            .map((l) => extractCanvaDesignId(l))
            .filter((x): x is string => Boolean(x))
        )
      );
    }
    if (body.designTokens !== undefined)
      updatePayload.design_tokens = body.designTokens;

    const { data, error } = await supabase
      .from("brand_kits")
      .update(updatePayload)
      .eq("id", id)
      .eq("user_id", user.id)
      .select()
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || "Brand Kit tidak ditemukan" },
        { status: 404 }
      );
    }

    return NextResponse.json({ brandKit: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { error } = await supabase
    .from("brand_kits")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
