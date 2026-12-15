import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { toSameOriginMediaUrl } from "@/lib/r2";

export async function GET(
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

  const [projRes, assetsRes, jobsRes, usageRes] = await Promise.all([
    supabase.from("projects").select("*").eq("id", id).single(),
    supabase
      .from("media_assets")
      .select("*")
      .eq("project_id", id)
      .order("slide_index", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("render_jobs")
      .select("*")
      .eq("project_id", id)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("usage_logs")
      .select("model_id, task_name, input_tokens, output_tokens, estimated_cost_usd, created_at")
      .eq("project_id", id)
      .order("created_at", { ascending: false }),
  ]);

  if (projRes.error || !projRes.data) {
    return NextResponse.json(
      { error: "Proyek tidak ditemukan" },
      { status: 404 }
    );
  }

  const usageLogs = usageRes.data || [];
  const totalCostUsd = usageLogs.reduce(
    (sum, row) => sum + Number(row.estimated_cost_usd || 0),
    0
  );
  const totalTokens = usageLogs.reduce(
    (sum, row) =>
      sum + Number(row.input_tokens || 0) + Number(row.output_tokens || 0),
    0
  );

  // Ubah semua URL R2 (pub-*.r2.dev) menjadi /api/media/... same-origin
  // agar Live Remotion Player, gambar logo, & download MP4 100% kebal blokir ISP r2.dev
  const project = { ...projRes.data };
  if (project.canva_thumbnail_url) {
    project.canva_thumbnail_url = toSameOriginMediaUrl(
      project.canva_thumbnail_url
    );
  }
  if (Array.isArray(project.canva_export_urls)) {
    project.canva_export_urls = project.canva_export_urls.map((u: unknown) =>
      typeof u === "string" ? (toSameOriginMediaUrl(u) ?? u) : u
    );
  }
  if (project.type === "video" && project.blueprint_json) {
    const bp = project.blueprint_json as Record<string, unknown>;
    const rewrittenClips = Array.isArray(bp.clips)
      ? bp.clips.map((c) => {
          const clip = c as Record<string, unknown>;
          return {
            ...clip,
            proxyUrl:
              toSameOriginMediaUrl(String(clip.proxyUrl || "")) ??
              clip.proxyUrl,
          };
        })
      : bp.clips;
    const vo = bp.voiceover as Record<string, unknown> | undefined;
    const rewrittenVoiceover = vo
      ? {
          ...vo,
          audioUrl:
            typeof vo.audioR2Key === "string" && vo.audioR2Key
              ? `/api/media/${vo.audioR2Key}`
              : toSameOriginMediaUrl(
                  typeof vo.audioUrl === "string" ? vo.audioUrl : null
                ),
        }
      : undefined;
    const am = bp.audioMix as Record<string, unknown> | undefined;
    const rewrittenAudioMix = am
      ? {
          ...am,
          bgmCustomUrl:
            typeof am.bgmCustomR2Key === "string" && am.bgmCustomR2Key
              ? `/api/media/${am.bgmCustomR2Key}`
              : toSameOriginMediaUrl(
                  typeof am.bgmCustomUrl === "string" ? am.bgmCustomUrl : null
                ),
          audioAssetBaseUrl: "/api/audio",
        }
      : undefined;
    const rewrittenOverlayAssets = Array.isArray(bp.overlayAssets)
      ? bp.overlayAssets.map((ov) => {
          const item = ov as Record<string, unknown>;
          return {
            ...item,
            url:
              typeof item.r2Key === "string" && item.r2Key
                ? `/api/media/${item.r2Key}`
                : toSameOriginMediaUrl(
                    typeof item.url === "string" ? item.url : null
                  ) ?? item.url,
          };
        })
      : undefined;
    project.blueprint_json = {
      ...bp,
      logoUrl: toSameOriginMediaUrl(
        typeof bp.logoUrl === "string" ? bp.logoUrl : null
      ),
      clips: rewrittenClips,
      ...(rewrittenOverlayAssets ? { overlayAssets: rewrittenOverlayAssets } : {}),
      ...(rewrittenVoiceover ? { voiceover: rewrittenVoiceover } : {}),
      ...(rewrittenAudioMix ? { audioMix: rewrittenAudioMix } : {}),
    };
  }

  const assets = (assetsRes.data || []).map((a) => ({
    ...a,
    public_url:
      (a.r2_key ? `/api/media/${a.r2_key}` : toSameOriginMediaUrl(a.public_url)) ??
      a.public_url,
  }));

  return NextResponse.json({
    project,
    assets,
    latestJob: jobsRes.data?.[0] ?? null,
    usageSummary: {
      totalCostUsd,
      totalTokens,
      logs: usageLogs,
    },
  });
}
