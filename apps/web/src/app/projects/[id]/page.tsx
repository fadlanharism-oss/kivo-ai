"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Download,
  Copy,
  Check,
  RefreshCw,
  Loader2,
  ArrowLeft,
  Cpu,
  Share2,
  ExternalLink,
  Wand2,
  Link2,
  FileDown,
  Save,
  Sparkles,
} from "lucide-react";
import type { CarouselBlueprint, VideoBlueprint } from "@studio/shared";
import { AppShell } from "@/components/AppShell";
import { VideoStudioView } from "@/components/VideoStudioView";

interface MediaAsset {
  id: string;
  role: string;
  public_url: string;
  file_name: string | null;
  slide_index: number | null;
  size_bytes?: number | null;
}

interface RenderJob {
  id: string;
  job_type: string;
  status: string;
  progress_pct: number;
  current_step: string | null;
  error_message: string | null;
}

interface ProjectPayload {
  project: {
    id: string;
    type: "carousel" | "video";
    title: string;
    status: string;
    caption: string | null;
    hashtags: string[];
    blueprint_json: CarouselBlueprint | VideoBlueprint | null;
    canva_design_id: string | null;
    canva_edit_url: string | null;
    canva_view_url: string | null;
    canva_thumbnail_url: string | null;
    canva_export_urls: string[] | null;
    error_message: string | null;
  };
  assets: MediaAsset[];
  latestJob: RenderJob | null;
  usageSummary: {
    totalCostUsd: number;
    totalTokens: number;
  };
}

export default function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [data, setData] = useState<ProjectPayload | null>(null);
  const [blueprint, setBlueprint] = useState<CarouselBlueprint | null>(null);
  const [canvaConnected, setCanvaConnected] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchProject = useCallback(async () => {
    const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
    if (!res.ok) return;
    const json: ProjectPayload = await res.json();
    setData(json);
    if (json.project.type === "carousel" && json.project.blueprint_json) {
      setBlueprint(
        (prev) => prev ?? (json.project.blueprint_json as CarouselBlueprint)
      );
    }
  }, [id]);

  useEffect(() => {
    fetchProject();
    fetch("/api/canva/status")
      .then((r) => r.json())
      .then((d) => setCanvaConnected(Boolean(d.connected)))
      .catch(() => {});
  }, [fetchProject]);

  useEffect(() => {
    const status = data?.project.status;
    if (!status || ["queued", "analyzing", "rendering"].includes(status)) {
      const timer = setInterval(fetchProject, 2500);
      return () => clearInterval(timer);
    }
  }, [data?.project.status, fetchProject]);

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function handleSaveCopyboard() {
    if (!blueprint) return;
    setBusyAction("save");
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${id}/blueprint`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(blueprint),
      });
      if (!res.ok) {
        const j = await res.json();
        throw new Error(j.error || "Gagal menyimpan perubahan");
      }
      setNotice("Perubahan naskah & caption berhasil disimpan!");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePushToCanva() {
    setBusyAction("canva");
    setNotice(null);
    try {
      if (blueprint) {
        await fetch(`/api/projects/${id}/blueprint`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(blueprint),
        });
      }
      const res = await fetch(`/api/projects/${id}/push-canva`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gagal memulai Canva MCP");
      setNotice(
        "Canva MCP sedang menciptakan variasi desain baru di akun Canva kamu ($0 biaya AI)..."
      );
      await fetchProject();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Gagal push ke Canva");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryFailedProject() {
    setBusyAction("retry");
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${id}/retry`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gagal mengulang generate");
      setNotice(
        "Berhasil masuk antrean ulang! Proxy video yang sudah jadi akan langsung dipakai ulang agar lebih cepat."
      );
      await fetchProject();
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Gagal mengulang generate"
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSyncCanvaExport() {
    setBusyAction("export");
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${id}/sync-canva-export`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gagal menarik export Canva");
      setNotice(
        `Berhasil menarik ${json.exportUrls?.length || 0} halaman PNG terbaru dari Canva! Klik Download ZIP untuk mengunduh semuanya.`
      );
      await fetchProject();
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Gagal menarik export Canva"
      );
    } finally {
      setBusyAction(null);
    }
  }

  const isVideoProject = data?.project.type === "video";
  const outputVideoAsset = (data?.assets || []).find(
    (a) => a.role === "output_video"
  );
  const rawPhotos = (data?.assets || []).filter((a) => a.role === "raw_input");
  const rawPhotoById = new Map(rawPhotos.map((p) => [p.id, p]));
  const canvaExports = Array.isArray(data?.project.canva_export_urls)
    ? data.project.canva_export_urls
    : [];

  const usdToIdr = Number(process.env.NEXT_PUBLIC_USD_TO_IDR || 16500);
  const costIdr = Math.round(
    (data?.usageSummary.totalCostUsd || 0) * usdToIdr
  );
  const isBusy =
    !data || ["queued", "analyzing", "rendering"].includes(data.project.status);
  const rawProjectError = data?.project.error_message || null;
  const isCanvaDailyLimit = rawProjectError
    ? rawProjectError.includes("CANVA_DAILY_LIMIT") ||
      rawProjectError.toLowerCase().includes("menyentuh limit harian") ||
      rawProjectError.toLowerCase().includes("quota_exceeded")
    : false;
  const cleanProjectError = rawProjectError
    ? rawProjectError.replace(/^CANVA_DAILY_LIMIT:\s*/i, "")
    : null;

  return (
    <AppShell pageTitle="Studio / Detail Konten">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5B6F64] hover:text-[#1D7A4F]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Kembali ke Dashboard
          </Link>
          <h1 className="mt-1.5 text-[26px] font-extrabold tracking-tight text-[#14261D]">
            {data?.project.title || "Memuat Proyek..."}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {data && (
            <div className="flex items-center gap-1.5 rounded-xl border border-[#DAE7D8] bg-[#EDF4EC] px-3.5 py-2 text-xs font-semibold text-[#165A3A]">
              <Cpu className="h-3.5 w-3.5 text-[#1D7A4F]" />
              <span>
                Modal AI: Rp {costIdr.toLocaleString("id-ID")} (
                {data.usageSummary.totalTokens.toLocaleString("id-ID")} token)
              </span>
            </div>
          )}
          {isVideoProject ? (
            outputVideoAsset?.public_url && (
              <a
                href={
                  outputVideoAsset.public_url.startsWith("/api/media/")
                    ? `${outputVideoAsset.public_url}?download=1`
                    : outputVideoAsset.public_url
                }
                download
                className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#16633F]"
              >
                <Download className="h-4 w-4" />
                Download MP4
              </a>
            )
          ) : (
            <a
              href={`/api/projects/${id}/download-zip`}
              className="inline-flex items-center gap-2 rounded-xl border border-[#DCE2D9] bg-white px-3.5 py-2 text-xs font-bold text-[#14261D] transition hover:bg-[#F1F4EF]"
            >
              <Download className="h-4 w-4 text-[#5B6F64]" />
              Download Pack (ZIP)
            </a>
          )}
          <button
            disabled
            title="Direct Publish ke IG & TikTok hadir di Fase 3"
            className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] px-3.5 py-2 text-xs font-semibold text-[#85968C]"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share IG/TikTok (Fase 3)
          </button>
        </div>
      </div>

      {/* Progres Realtime */}
      {isBusy && (
        <div className="mt-6 rounded-2xl border border-[#CBE0CA] bg-[#EDF4EC] p-6">
          <div className="flex items-center justify-between text-sm font-bold text-[#14261D]">
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[#1D7A4F]" />
              {data?.latestJob?.current_step ||
                "Sedang memproses di Kivo Worker..."}
            </span>
            <span className="text-[#1D7A4F]">
              {data?.latestJob?.progress_pct ?? 10}%
            </span>
          </div>
          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-white">
            <div
              style={{ width: `${data?.latestJob?.progress_pct ?? 10}%` }}
              className="h-full rounded-full bg-[#1D7A4F] transition-all duration-500"
            />
          </div>
        </div>
      )}

      {cleanProjectError &&
        (isCanvaDailyLimit ? (
          <div className="mt-5 flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs leading-relaxed text-red-900">
            <div className="space-y-1">
              <div className="text-sm font-bold text-red-800">
                Limit Harian Akun Canva Tercapai
              </div>
              <p>{cleanProjectError}</p>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-700 transition hover:bg-red-100"
            >
              <Link2 className="h-3.5 w-3.5" />
              Kelola / Ganti Akun Canva
            </Link>
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-800">
            <span>{cleanProjectError}</span>
            {data?.project.status === "failed" && (
              <button
                type="button"
                onClick={handleRetryFailedProject}
                disabled={busyAction === "retry"}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
              >
                {busyAction === "retry" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Coba Generate Ulang
              </button>
            )}
          </div>
        ))}

      {notice && (
        <div className="mt-4 rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] p-3.5 text-xs font-medium text-[#165A3A]">
          {notice}
        </div>
      )}

      {isVideoProject ? (
        <VideoStudioView
          key={
            data?.project.blueprint_json
              ? `loaded-${(data.project.blueprint_json as VideoBlueprint).voiceover?.audioR2Key || "no-vo"}`
              : "empty"
          }
          projectId={id}
          initialBlueprint={
            (data?.project.blueprint_json as VideoBlueprint | null) ?? null
          }
          outputVideoUrl={outputVideoAsset?.public_url ?? null}
          outputVideoSizeBytes={outputVideoAsset?.size_bytes ?? null}
          isBusy={isBusy}
          onRefresh={fetchProject}
          onNotice={setNotice}
        />
      ) : (
      <>
      {/* HERO CANVA STUDIO CARD */}
      <section className="mt-6 rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
        <div className="grid items-center gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#D4E4D3] bg-[#EDF4EC] px-3 py-1 text-xs font-bold text-[#1D7A4F]">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Kivo × Canva MCP Studio</span>
            </div>
            <h2 className="text-xl font-extrabold text-[#14261D]">
              {data?.project.canva_edit_url
                ? "Desain Kreatif Baru Sudah Siap di Akun Canva Kamu!"
                : canvaConnected
                  ? "Kirim Konsep Ini ke Canva AI ($0 Token Tambahan)"
                  : "Hubungkan Akun Canva untuk Membuat Desain Editable Otomatis"}
            </h2>
            <p className="text-sm leading-relaxed text-[#5B6F64]">
              {data?.project.canva_edit_url
                ? "Buka langsung di editor Canva untuk memoles teks, geser layout, atau tambah elemen sesuka hati. Setelah selesai, klik 'Tarik PNG Final' untuk menyimpannya di Kivo."
                : "Setiap desain dibuat langsung di akun Canva milikmu dengan Gemini Vision QA, dan bebas kamu edit penuh sebelum tayang."}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {data?.project.canva_edit_url ? (
                <>
                  <a
                    href={data.project.canva_edit_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-5 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-[#16633F]"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Buka &amp; Edit Langsung di Canva</span>
                  </a>
                  <button
                    onClick={handlePushToCanva}
                    disabled={busyAction !== null || isBusy}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#DCE2D9] bg-white px-4 py-3 text-xs font-semibold text-[#14261D] transition hover:bg-[#F6F7F4] disabled:opacity-60"
                  >
                    {busyAction === "canva" ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#1D7A4F]" />
                    ) : (
                      <RefreshCw className="h-4 w-4 text-[#5B6F64]" />
                    )}
                    <span>Buat Variasi Baru ($0 AI)</span>
                  </button>
                  <button
                    onClick={handleSyncCanvaExport}
                    disabled={busyAction !== null || isBusy}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] px-4 py-3 text-xs font-bold text-[#1D7A4F] transition hover:bg-[#E1EFE0] disabled:opacity-60"
                  >
                    {busyAction === "export" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileDown className="h-4 w-4" />
                    )}
                    <span>Tarik PNG Final dari Canva</span>
                  </button>
                </>
              ) : canvaConnected ? (
                <button
                  onClick={handlePushToCanva}
                  disabled={busyAction !== null || isBusy}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
                >
                  {busyAction === "canva" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wand2 className="h-4 w-4" />
                  )}
                  <span>Buat Desain Baru di Canva Sekarang ($0 AI)</span>
                </button>
              ) : (
                <a
                  href={`/api/canva/connect?returnTo=${encodeURIComponent(`/projects/${id}`)}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#16633F]"
                >
                  <Link2 className="h-4 w-4" />
                  <span>Hubungkan Akun Canva Sekarang</span>
                </a>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            {data?.project.canva_thumbnail_url ? (
              <div className="overflow-hidden rounded-2xl border border-[#E5E9E2] bg-[#F6F7F4] p-2">
                <img
                  src={data.project.canva_thumbnail_url}
                  alt="Preview Desain Canva"
                  className="max-h-72 w-full rounded-xl object-contain"
                />
              </div>
            ) : (
              <div className="flex h-52 flex-col items-center justify-center rounded-2xl border border-dashed border-[#D8E0D5] bg-[#F9FAF8] p-6 text-center text-xs text-[#6B7F74]">
                <Wand2 className="mb-2 h-7 w-7 text-[#1D7A4F]/70" />
                <span>
                  Preview desain Canva akan muncul di sini setelah Canva MCP
                  selesai membuat desain.
                </span>
              </div>
            )}
          </div>
        </div>

        {canvaExports.length > 0 && (
          <div className="mt-6 border-t border-[#EFF2EC] pt-5">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#1D7A4F]">
              Hasil Export PNG Terbaru dari Canva ({canvaExports.length} halaman)
            </h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {canvaExports.map((url, idx) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="overflow-hidden rounded-xl border border-[#E5E9E2] bg-[#F6F7F4] transition hover:border-[#1D7A4F]"
                >
                  <img
                    src={url}
                    alt={`Export ${idx + 1}`}
                    className="aspect-[4/5] w-full object-cover"
                  />
                </a>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* COPYBOARD PER SLIDE & CAPTION */}
      <div className="mt-7 grid gap-6 lg:grid-cols-12">
        {/* Naskah & Foto Terkurasi per Slide */}
        <div className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#14261D]">
              Naskah &amp; Kurasi Foto per Slide ({blueprint?.slides.length || 0}
              )
            </h2>
            <button
              onClick={handleSaveCopyboard}
              disabled={!blueprint || busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE2D9] bg-white px-3.5 py-2 text-xs font-semibold text-[#14261D] transition hover:bg-[#F1F4EF] disabled:opacity-50"
            >
              {busyAction === "save" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D7A4F]" />
              ) : (
                <Save className="h-3.5 w-3.5 text-[#1D7A4F]" />
              )}
              <span>Simpan Naskah</span>
            </button>
          </div>

          {blueprint?.slides.map((slide, idx) => {
            const photoId = slide.photoAssetIds?.[0] || slide.photoAssetId;
            const photo = photoId ? rawPhotoById.get(photoId) : null;
            const slideCopyText = [
              slide.eyebrow,
              slide.headline,
              slide.body,
              ...(slide.bullets || []),
              slide.ctaLabel,
            ]
              .filter(Boolean)
              .join("\n");

            return (
              <div
                key={slide.slideNumber}
                className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-[#EDF4EC] px-2.5 py-0.5 text-xs font-bold text-[#1D7A4F]">
                    Slide {String(slide.slideNumber).padStart(2, "0")}
                  </span>
                  <button
                    onClick={() =>
                      copyText(`slide-${slide.slideNumber}`, slideCopyText)
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCE2D9] bg-[#FAFBF9] px-2.5 py-1 text-[11px] font-semibold text-[#42584D] hover:bg-[#EDF4EC] hover:text-[#1D7A4F]"
                  >
                    {copiedKey === `slide-${slide.slideNumber}` ? (
                      <>
                        <Check className="h-3 w-3 text-[#1D7A4F]" /> Disalin
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy Teks Slide
                      </>
                    )}
                  </button>
                </div>

                <div className="mt-3 grid gap-4 sm:grid-cols-12">
                  {photo && (
                    <div className="sm:col-span-3">
                      <img
                        src={photo.public_url}
                        alt={photo.file_name || "Foto"}
                        className="aspect-square w-full rounded-xl border border-[#E5E9E2] object-cover"
                      />
                    </div>
                  )}
                  <div
                    className={`space-y-2.5 ${photo ? "sm:col-span-9" : "sm:col-span-12"}`}
                  >
                    <input
                      value={slide.headline}
                      onChange={(e) =>
                        setBlueprint((prev) => {
                          if (!prev) return prev;
                          const slides = prev.slides.map((s, i) =>
                            i === idx ? { ...s, headline: e.target.value } : s
                          );
                          return { ...prev, slides };
                        })
                      }
                      className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-sm font-bold text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                    />
                    <textarea
                      rows={2}
                      value={slide.body || ""}
                      onChange={(e) =>
                        setBlueprint((prev) => {
                          if (!prev) return prev;
                          const slides = prev.slides.map((s, i) =>
                            i === idx ? { ...s, body: e.target.value } : s
                          );
                          return { ...prev, slides };
                        })
                      }
                      className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs leading-relaxed text-[#42584D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Caption & Palet GSM */}
        <div className="space-y-5 lg:col-span-5">
          <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#14261D]">
                Caption &amp; Hashtags Siap Posting
              </h2>
              <button
                onClick={() =>
                  copyText(
                    "caption",
                    [
                      blueprint?.caption || data?.project.caption || "",
                      "",
                      (
                        blueprint?.hashtags ||
                        data?.project.hashtags ||
                        []
                      ).join(" "),
                    ]
                      .join("\n")
                      .trim()
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE2D9] bg-[#FAFBF9] px-3 py-1.5 text-xs font-semibold text-[#14261D] hover:bg-[#EDF4EC] hover:text-[#1D7A4F]"
              >
                {copiedKey === "caption" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#1D7A4F]" /> Tersalin!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy Caption
                  </>
                )}
              </button>
            </div>
            <textarea
              rows={7}
              value={blueprint?.caption || data?.project.caption || ""}
              onChange={(e) =>
                setBlueprint((prev) =>
                  prev ? { ...prev, caption: e.target.value } : prev
                )
              }
              className="mt-3 w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] p-3 text-sm leading-relaxed text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
            />
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {(blueprint?.hashtags || data?.project.hashtags || []).map(
                (tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[#EDF4EC] px-2 py-0.5 text-xs font-medium text-[#1D7A4F]"
                  >
                    {tag}
                  </span>
                )
              )}
            </div>
          </div>

          {blueprint?.designTokens?.palette && (
            <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
              <h3 className="text-sm font-bold text-[#14261D]">
                Palet GSM (Klik untuk Copy HEX)
              </h3>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {Object.entries(blueprint.designTokens.palette).map(
                  ([label, hex]) => (
                    <button
                      key={label}
                      onClick={() => copyText(`hex-${label}`, hex)}
                      className="flex items-center gap-2 rounded-xl border border-[#E5E9E2] bg-[#F9FAF8] px-2.5 py-2 text-left text-[11px] transition hover:border-[#1D7A4F]"
                    >
                      <span
                        style={{ backgroundColor: hex }}
                        className="h-5 w-5 shrink-0 rounded-md border border-black/10"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[10px] text-[#6B7F74]">
                          {label}
                        </div>
                        <div className="font-mono font-bold text-[#14261D]">
                          {copiedKey === `hex-${label}` ? "Copied!" : hex}
                        </div>
                      </div>
                    </button>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      </>
      )}
    </AppShell>
  );
}
