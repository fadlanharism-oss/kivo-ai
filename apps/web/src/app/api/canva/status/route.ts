import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET() {
  const configured = Boolean(
    process.env.CANVA_CLIENT_ID?.trim() &&
      process.env.CANVA_CLIENT_SECRET?.trim()
  );

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({
      configured,
      connected: false,
      displayName: null,
      workspace: null,
    });
  }

  const [connRes, profileRes, kitsRes] = await Promise.all([
    supabase
      .from("canva_connections")
      .select("display_name, expires_at")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("full_name, credit_balance")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("brand_kits")
      .select("name")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1),
  ]);

  const primaryBrandName =
    kitsRes.data?.[0]?.name || profileRes.data?.full_name || "KIVO STUDIO";

  return NextResponse.json({
    configured,
    connected: Boolean(connRes.data),
    displayName: connRes.data?.display_name ?? null,
    workspace: {
      email: user.email ?? null,
      fullName:
        profileRes.data?.full_name || user.email?.split("@")[0] || "Pemilik Toko",
      creditBalance: profileRes.data?.credit_balance ?? 0,
      primaryBrandName,
    },
  });
}

export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await supabase.from("canva_connections").delete().eq("user_id", user.id);
  return NextResponse.json({ disconnected: true });
}
