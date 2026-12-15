"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Send,
  Sparkles,
  RefreshCw,
  FileDown,
  ExternalLink,
  Loader2,
  Wand2,
  Link2,
  Download,
  CheckCircle2,
  AlertTriangle,
  Layers,
} from "lucide-react";
import type { CarouselBlueprint } from "@studio/shared";

interface CarouselStudioViewProps {
  projectId: string;
  canvaConnected: boolean;
  canvaDesignId: string | null;
  canvaEditUrl: string | null;
  canvaThumbnailUrl: string | null;
  canvaExports: string[];
  blueprint: CarouselBlueprint | null;
  isBusy: boolean;
  busyStepText: string | null;
  busyProgressPct: number;
  busyAction: string | null;
  onPushToCanva: () => Promise<void>;
  onSyncCanvaExport: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string | null) => void;
}

const QUICK_REVISIONS = [
  "Perbesar ukuran judul agar lebih mencolok dan rapikan jaraknya",
  "Perbaiki teks yang bertumpuk, terpotong, atau menabrak foto",
  "Tingkatkan kontras warna teks agar mudah dibaca",
  "Pindahkan logo brand ke pojok kanan atas dengan ukuran proporsional",
  "Sinkronkan semua teks slide ini persis sesuai naskah Copyboard terbaru",
];

export function CarouselStudioView({
  projectId,
  canvaConnected,
  canvaDesignId,
  canvaEditUrl,
  canvaThumbnailUrl,
  canvaExports,
  blueprint,
  isBusy,
  busyStepText,
  busyProgressPct,
  busyAction,
  onPushToCanva,
  onSyncCanvaExport,
  onRefresh,
  onNotice,
}: CarouselStudioViewProps) {
  const slideUrls =
    canvaExports.length > 0
      ? canvaExports
      : canvaThumbnailUrl
        ? [canvaThumbnailUrl]
        : [];
  const totalSlides = Math.max(
    slideUrls.length,
    blueprint?.slides.length || 0,
    1
  );

  const [activeSlide, setActiveSlide] = useState(0);
  const [editScope, setEditScope] = useState<"current" | "all">("current");
  const [instruction, setInstruction] = useState("");
  const [sendingRevision, setSendingRevision] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const revisions = blueprint?.canvaRevisions || [];

  useEffect(() => {
    if (activeSlide >= totalSlides) {
      setActiveSlide(Math.max(0, totalSlides - 1));
    }
  }, [activeSlide, totalSlides]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [revisions.length, isBusy]);

  const currentSlideNumber = activeSlide + 1;
  const activeImageUrl =
    slideUrls[activeSlide] || (activeSlide === 0 ? canvaThumbnailUrl : null);
  const activeBlueprintSlide = blueprint?.slides[activeSlide] || null;
  const hasCanvaDesign = Boolean(canvaDesignId || canvaEditUrl);

  async function handleSendRevision(customText?: string) {
    const text = (customText ?? instruction).trim();
    if (!text || sendingRevision || isBusy) return;

    setSendingRevision(true);
    onNotice(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/edit-canva`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instruction: text,
          targetPageIndices:
            editScope === "current" ? [currentSlideNumber] : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Gagal mengirim instruksi revisi");
      }
      setInstruction("");
      onNotice(
        editScope === "current"
          ? `Revisi Slide ${String(currentSlideNumber).padStart(2, "0")} sedang diterapkan langsung ke Canva...`
          : "Revisi semua slide sedang diterapkan langsung ke Canva..."
      );
      await onRefresh();
    } catch (err) {
      onNotice(
        err instanceof Error ? err.message : "Gagal mengirim revisi Canva"
      );
    } finally {
      setSendingRevision(false);
    }
  }

  return (
    <section className="mt-6 overflow-hidden rounded-2xl border border-[#DCE4DA] bg-white shadow-[0_2px_10px_rgba(16,42,30,0.05)]">
      {/* STUDIO TOOLBAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E9E2] bg-[#FAFBF9] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#133827] px-3 py-1 text-[11px] font-bold text-[#B9F36B]">
            <Sparkles className="h-3 w-3" />
            <span>Kivo Carousel Studio</span>
          </div>
          <span className="text-xs font-semibold text-[#5B6F64]">
            {hasCanvaDesign
              ? `Canva MCP Aktif • Slide ${String(currentSlideNumber).padStart(2, "0")} / ${String(totalSlides).padStart(2, "0")}`
              : "Siap generate desain Canva MCP"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasCanvaDesign ? (
            <>
              <button
                type="button"
                onClick={onSyncCanvaExport}
                disabled={busyAction !== null || isBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] px-3 py-1.5 text-xs font-bold text-[#1D7A4F] transition hover:bg-[#E1EFE0] disabled:opacity-60"
              >
                {busyAction === "export" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileDown className="h-3.5 w-3.5" />
                )}
                <span>Tarik PNG HD</span>
              </button>
              <button
                type="button"
                onClick={onPushToCanva}
                disabled={busyAction !== null || isBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE2D9] bg-white px-3 py-1.5 text-xs font-semibold text-[#14261D] transition hover:bg-[#F1F4EF] disabled:opacity-60"
              >
                {busyAction === "canva" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D7A4F]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-[#5B6F64]" />
                )}
                <span>Buat Variasi Baru ($0 AI)</span>
              </button>
              {canvaEditUrl && (
                <a
                  href={canvaEditUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Opsional: buka editor Canva eksternal di tab baru"
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5E9E2] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#5B6F64] transition hover:border-[#1D7A4F] hover:text-[#1D7A4F]"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Buka di Canva</span>
                </a>
              )}
            </>
          ) : canvaConnected ? (
            <button
              type="button"
              onClick={onPushToCanva}
              disabled={busyAction !== null || isBusy}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
            >
              {busyAction === "canva" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              <span>Generate Desain Canva ($0 AI)</span>
            </button>
          ) : (
            <a
              href={`/api/canva/connect?returnTo=${encodeURIComponent(`/projects/${projectId}`)}`}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#16633F]"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Hubungkan Akun Canva</span>
            </a>
          )}
        </div>
      </div>

      {/* MAIN STUDIO WORKSPACE: SLIDE STAGE (LEFT) + AI REVISION CHAT (RIGHT) */}
      <div className="grid lg:grid-cols-12">
        {/* LEFT: IN-APP INTERACTIVE SLIDE VIEWER */}
        <div className="flex flex-col justify-between border-b border-[#E5E9E2] bg-[#101D17] p-5 lg:col-span-7 lg:border-b-0 lg:border-r">
          <div className="relative flex min-h-[420px] flex-1 items-center justify-center">
            {activeImageUrl ? (
              <div className="relative mx-auto flex max-w-[360px] flex-col items-center">
                <div className="overflow-hidden rounded-2xl border border-white/15 bg-black/40 shadow-2xl">
                  <img
                    src={activeImageUrl}
                    alt={`Slide ${currentSlideNumber}`}
                    className="max-h-[460px] w-full object-contain"
                  />
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-white/80">
                    Slide {String(currentSlideNumber).padStart(2, "0")} /{" "}
                    {String(totalSlides).padStart(2, "0")}
                  </span>
                  <a
                    href={
                      activeImageUrl.startsWith("/api/media/")
                        ? `${activeImageUrl}?download=1`
                        : activeImageUrl
                    }
                    download={`slide-${String(currentSlideNumber).padStart(2, "0")}.png`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#B9F36B] transition hover:bg-white/20"
                  >
                    <Download className="h-3 w-3" />
                    <span>Simpan PNG</span>
                  </a>
                </div>
              </div>
            ) : hasCanvaDesign ? (
              <div className="max-w-sm rounded-2xl border border-dashed border-white/20 bg-white/5 p-6 text-center">
                <Layers className="mx-auto mb-2.5 h-8 w-8 text-[#B9F36B]" />
                <p className="text-sm font-bold text-white">
                  Preview Slide {String(currentSlideNumber).padStart(2, "0")}{" "}
                  Belum Dimuat
                </p>
                <p className="mt-1 text-xs leading-relaxed text-white/65">
                  {activeBlueprintSlide?.headline ||
                    "Klik Tarik PNG HD di kanan atas untuk memuat preview semua halaman dari Canva ke dalam Kivo."}
                </p>
                <button
                  type="button"
                  onClick={onSyncCanvaExport}
                  disabled={busyAction !== null || isBusy}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#B9F36B] px-4 py-2 text-xs font-bold text-[#133827] transition hover:bg-[#a8e853] disabled:opacity-60"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  <span>Muat Semua Slide Sekarang</span>
                </button>
              </div>
            ) : (
              <div className="max-w-sm rounded-2xl border border-dashed border-white/20 bg-white/5 p-6 text-center">
                <Wand2 className="mx-auto mb-2.5 h-8 w-8 text-[#B9F36B]" />
                <p className="text-sm font-bold text-white">
                  Pratinjau Carousel di Dalam Kivo
                </p>
                <p className="mt-1 text-xs leading-relaxed text-white/65">
                  {canvaConnected
                    ? "Klik Generate Desain Canva di kanan atas agar seluruh slide tampil langsung di sini dan siap direvisi via AI Chat."
                    : "Hubungkan akun Canva kamu agar Kivo dapat membuat & menampilkan seluruh slide carousel langsung di jendela ini."}
                </p>
              </div>
            )}

            {/* Prev / Next Navigation Buttons */}
            {totalSlides > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setActiveSlide((prev) =>
                      prev > 0 ? prev - 1 : totalSlides - 1
                    )
                  }
                  aria-label="Slide sebelumnya"
                  className="absolute left-0 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur transition hover:bg-black/80"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveSlide((prev) =>
                      prev < totalSlides - 1 ? prev + 1 : 0
                    )
                  }
                  aria-label="Slide berikutnya"
                  className="absolute right-0 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur transition hover:bg-black/80"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}
          </div>

          {/* FILMSTRIP THUMBNAILS */}
          <div className="mt-4 flex items-center gap-2 overflow-x-auto border-t border-white/10 pt-3.5">
            {Array.from({ length: totalSlides }).map((_, idx) => {
              const thumb = slideUrls[idx] || (idx === 0 ? canvaThumbnailUrl : null);
              const isSelected = idx === activeSlide;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveSlide(idx)}
                  className={`group relative flex h-16 w-14 shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border-2 transition ${
                    isSelected
                      ? "border-[#B9F36B] ring-2 ring-[#B9F36B]/30"
                      : "border-white/15 bg-white/5 hover:border-white/40"
                  }`}
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={`Thumb ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-[11px] font-bold text-white/60">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                  )}
                  <span
                    className={`absolute bottom-0.5 right-0.5 rounded px-1 text-[9px] font-bold ${
                      isSelected
                        ? "bg-[#B9F36B] text-[#133827]"
                        : "bg-black/70 text-white/90"
                    }`}
                  >
                    {idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT: KIVO AI REVISION CHAT PANEL */}
        <div className="flex flex-col bg-white lg:col-span-5">
          <div className="border-b border-[#E5E9E2] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#14261D]">
                  Chat Revisi AI (Langsung di Kivo)
                </h3>
                <p className="text-[11px] text-[#6B7F74]">
                  Tulis revisi teks, layout, warna, atau logo — Kivo mengeksekusi
                  ke Canva MCP otomatis tanpa pindah tab.
                </p>
              </div>
            </div>

            {/* Scope Selector */}
            <div className="mt-2.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditScope("current")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  editScope === "current"
                    ? "bg-[#133827] text-[#B9F36B]"
                    : "border border-[#DCE2D9] bg-[#F9FAF8] text-[#5B6F64] hover:bg-[#EDF4EC]"
                }`}
              >
                Slide Aktif (Slide {String(currentSlideNumber).padStart(2, "0")})
              </button>
              <button
                type="button"
                onClick={() => setEditScope("all")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  editScope === "all"
                    ? "bg-[#133827] text-[#B9F36B]"
                    : "border border-[#DCE2D9] bg-[#F9FAF8] text-[#5B6F64] hover:bg-[#EDF4EC]"
                }`}
              >
                Semua Slide ({totalSlides})
              </button>
            </div>
          </div>

          {/* Chat Thread */}
          <div className="flex-1 space-y-3 overflow-y-auto bg-[#F9FAF8] p-4" style={{ maxHeight: 340, minHeight: 230 }}>
            {revisions.length === 0 && !isBusy ? (
              <div className="space-y-2.5">
                <div className="rounded-2xl rounded-tl-sm border border-[#E2EAE0] bg-white p-3 text-xs leading-relaxed text-[#2E4338]">
                  Halo! Desain carousel kamu sudah siap ditinjau di sebelah kiri.
                  Pilih slide yang mau diperbaiki, lalu ketik instruksi revisi di
                  bawah atau klik tombol cepat ini:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REVISIONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={!hasCanvaDesign || sendingRevision || isBusy}
                      onClick={() => handleSendRevision(preset)}
                      className="rounded-xl border border-[#D4E4D3] bg-[#EDF4EC] px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#165A3A] transition hover:bg-[#DFF0DD] disabled:opacity-50"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {revisions.map((rev) => (
                  <div key={rev.id} className="space-y-2">
                    {/* User bubble */}
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#133827] px-3.5 py-2.5 text-xs text-white">
                        <div className="mb-1 text-[10px] font-bold text-[#B9F36B]">
                          {rev.targetPages === "all"
                            ? "Semua Slide"
                            : `Slide ${rev.targetPages.join(", ")}`}
                        </div>
                        <p className="leading-relaxed">{rev.instruction}</p>
                      </div>
                    </div>

                    {/* AI result bubble */}
                    <div className="flex justify-start">
                      <div
                        className={`max-w-[90%] rounded-2xl rounded-tl-sm border px-3.5 py-2.5 text-xs leading-relaxed ${
                          rev.status === "completed"
                            ? "border-[#D4E4D3] bg-white text-[#14261D]"
                            : "border-red-200 bg-red-50 text-red-900"
                        }`}
                      >
                        <div className="mb-1 flex items-center gap-1 text-[10px] font-bold">
                          {rev.status === "completed" ? (
                            <>
                              <CheckCircle2 className="h-3 w-3 text-[#1D7A4F]" />
                              <span className="text-[#1D7A4F]">
                                Selesai diterapkan di Canva
                              </span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="h-3 w-3 text-red-600" />
                              <span className="text-red-700">
                                Revisi tidak dapat diterapkan
                              </span>
                            </>
                          )}
                        </div>
                        <p>{rev.summary}</p>
                      </div>
                    </div>
                  </div>
                ))}

                {isBusy && (
                  <div className="flex justify-start">
                    <div className="max-w-[90%] rounded-2xl rounded-tl-sm border border-[#CBE0CA] bg-[#EDF4EC] px-3.5 py-2.5 text-xs text-[#165A3A]">
                      <div className="flex items-center gap-2 font-semibold">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D7A4F]" />
                        <span>
                          {busyStepText || "Menerapkan revisi ke Canva MCP..."} (
                          {busyProgressPct}%)
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick chips strip when history already exists */}
          {revisions.length > 0 && hasCanvaDesign && (
            <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#EFF2EC] bg-white px-3 py-2">
              {QUICK_REVISIONS.slice(0, 3).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={sendingRevision || isBusy}
                  onClick={() => handleSendRevision(preset)}
                  className="shrink-0 rounded-lg border border-[#DCE2D9] bg-[#FAFBF9] px-2 py-1 text-[10px] font-semibold text-[#42584D] transition hover:border-[#1D7A4F] hover:text-[#1D7A4F] disabled:opacity-50"
                >
                  {preset.slice(0, 34)}…
                </button>
              ))}
            </div>
          )}

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendRevision();
            }}
            className="border-t border-[#E5E9E2] bg-white p-3"
          >
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={instruction}
                disabled={!hasCanvaDesign || sendingRevision || isBusy}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendRevision();
                  }
                }}
                placeholder={
                  hasCanvaDesign
                    ? `Ketik revisi untuk ${editScope === "current" ? `Slide ${String(currentSlideNumber).padStart(2, "0")}` : "semua slide"} (mis. "perbesar judul & ganti warna background jadi cream")...`
                    : "Generate desain Canva dulu untuk mulai revisi via chat..."
                }
                className="flex-1 resize-none rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={
                  !hasCanvaDesign ||
                  !instruction.trim() ||
                  sendingRevision ||
                  isBusy
                }
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1D7A4F] text-white transition hover:bg-[#16633F] disabled:opacity-50"
                title="Kirim instruksi revisi ke Canva MCP"
              >
                {sendingRevision ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
