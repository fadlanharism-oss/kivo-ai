import { NextResponse } from "next/server";
import {
  CarouselBlueprintSchema,
  VideoBlueprintSchema,
  sanitizeVideoBlueprint,
} from "@studio/shared";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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

    const { data: existing, error: fetchErr } = await supabase
      .from("projects")
      .select("id, type")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { error: "Proyek tidak ditemukan" },
        { status: 404 }
      );
    }

    const body = await request.json();
    const blueprint =
      existing.type === "video"
        ? sanitizeVideoBlueprint(VideoBlueprintSchema.parse(body))
        : CarouselBlueprintSchema.parse(body);

    const { data, error } = await supabase
      .from("projects")
      .update({
        blueprint_json: blueprint,
        caption: blueprint.caption,
        hashtags: blueprint.hashtags,
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .select()
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || "Gagal menyimpan perubahan blueprint" },
        { status: 404 }
      );
    }

    return NextResponse.json({ project: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Blueprint tidak valid";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
