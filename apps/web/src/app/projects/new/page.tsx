"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Upload,
  Image as ImageIcon,
  Loader2,
  X,
  SlidersHorizontal,
  CalendarDays,
  CheckCircle2,
  Film,
  FileText,
  Layers,
  Download,
  ExternalLink,
  PencilLine,
  Palette,
  Music,
  Play,
  Square,
} from "lucide-react";
import {
  VIDEO_BGM_CATALOG,
  type VideoBgmPreset,
  type VideoTransitionStyle,
} from "@studio/shared";
import { AppShell } from "@/components/AppShell";

interface BrandKitOption {
  id: string;
  name: string;
  status: string;
  design_tokens?: {
    palette?: {
      primary?: string;
      secondary?: string;
      accent?: string;
      background?: string;
    };
    typography?: {
      headingFont?: string;
      bodyFont?: string;
    };
  };
}

interface RecentProjectItem {
  id: string;
  title: string;
  type: string;
  status: string;
  caption: string | null;
  canva_edit_url: string | null;
  canva_thumbnail_url: string | null;
  created_at: string;
}

interface UploadedItem {
  r2Key: string;
  publicUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  role: "raw_input" | "reference";
  previewUrl: string;
}

function inferClientMime(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

async function uploadToR2Direct(
  file: File,
  role: "raw_input" | "reference"
): Promise<UploadedItem> {
  const mimeType = inferClientMime(file);

  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1" ||
      window.location.hostname.startsWith("169.254.") ||
      window.location.hostname.startsWith("192.168."));

  // Di produksi (Netlify/Vercel), serverless function memiliki batas payload ~6 MB.
  // Untuk file > 4 MB di host produksi, otomatis gunakan Presigned PUT langsung ke Cloudflare R2!
  const usePresignedPut = !isLocalHost && file.size > 4 * 1024 * 1024;

  if (usePresignedPut) {
    const preRes = await fetch("/api/uploads/presign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName: file.name,
        contentType: mimeType,
        sizeBytes: file.size,
        scope: role,
      }),
    });
    const preJson = await preRes.json();
    if (!preRes.ok) {
      throw new Error(preJson.error || `Gagal menyiapkan upload ${file.name}`);
    }
    const putRes = await fetch(preJson.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(
        `Gagal direct upload ${file.name} ke Cloudflare R2 (HTTP ${putRes.status}). Pastikan CORS R2 mengizinkan domain situs ini.`
      );
    }
    return {
      r2Key: String(preJson.r2Key),
      publicUrl: String(preJson.publicUrl),
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      role,
      previewUrl: URL.createObjectURL(file),
    };
  }

  // Kirim raw binary body langsung (bukan FormData) agar upload video >10MB hingga 250MB
  // 100% stabil di lokal dan bebas error "Failed to parse body as FormData".
  const res = await fetch("/api/uploads/direct", {
    method: "POST",
    headers: {
      "Content-Type": mimeType,
      "X-File-Name": encodeURIComponent(file.name),
      "X-File-Scope": role,
    },
    body: file,
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `Upload gagal (HTTP ${res.status}): ${text.slice(0, 140) || "Respons server tidak valid"}`
    );
  }
  if (!res.ok) {
    throw new Error(
      (typeof data.error === "string" && data.error) ||
        `Gagal mengunggah ${file.name}`
    );
  }

  return {
    r2Key: String(data.r2Key),
    publicUrl: String(data.publicUrl),
    fileName: file.name,
    mimeType: String(data.mimeType || mimeType),
    sizeBytes: file.size,
    role,
    previewUrl: URL.createObjectURL(file),
  };
}

export default function NewCarouselProjectPage() {
  const router = useRouter();
  const [brandKits, setBrandKits] = useState<BrandKitOption[]>([]);
  const [brandKitId, setBrandKitId] = useState<string>("");
  const [recentProject, setRecentProject] = useState<RecentProjectItem | null>(
    null
  );
  const [creditBalance, setCreditBalance] = useState<number | null>(null);

  const [contentType, setContentType] = useState<"carousel" | "video">(
    "carousel"
  );
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [targetAudience, setTargetAudience] = useState(
    "Anak muda & pelanggan UMKM Indonesia usia 18–35 tahun"
  );
  const [goal, setGoal] = useState("edukasi");
  const [slideCount, setSlideCount] = useState(6);
  const [targetDurationSec, setTargetDurationSec] = useState(25);
  const [pacing, setPacing] = useState<
    "fast_tiktok" | "balanced_reels" | "calm_story"
  >("balanced_reels");
  const [subtitleStyle, setSubtitleStyle] = useState<
    "bold_pill" | "kinetic_pop" | "minimal_editorial"
  >("bold_pill");
  const [voiceoverMode, setVoiceoverMode] = useState<
    "auto" | "always_tts" | "original_only"
  >("auto");
  const [ttsVoice, setTtsVoice] = useState<
    "id_female" | "id_male" | "en_female" | "en_male"
  >("id_female");
  const [ttsSpeed, setTtsSpeed] = useState(1.08);
  const [transitionStyle, setTransitionStyle] =
    useState<VideoTransitionStyle>("auto_mix");
  const [bgmPreset, setBgmPreset] = useState<VideoBgmPreset>("lofi_chill");
  const [bgmCustomUrl, setBgmCustomUrl] = useState<string | null>(null);
  const [bgmCustomR2Key, setBgmCustomR2Key] = useState<string | null>(null);
  const [bgmCustomName, setBgmCustomName] = useState<string | null>(null);
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [ctaText, setCtaText] = useState("");
  const [outputLanguage, setOutputLanguage] = useState<"id" | "en">("id");
  const [additionalNotes, setAdditionalNotes] = useState("");

  const [rawPhotos, setRawPhotos] = useState<UploadedItem[]>([]);
  const [rawVideos, setRawVideos] = useState<UploadedItem[]>([]);
  const [refPhotos, setRefPhotos] = useState<UploadedItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/brand-kits")
      .then((r) => r.json())
      .then((d) => {
        const list: BrandKitOption[] = d.brandKits || [];
        setBrandKits(list);
        const firstReady = list.find((b) => b.status === "ready");
        if (firstReady) {
          setBrandKitId((prev) => prev || firstReady.id);
        }
      })
      .catch(() => {});

    fetch("/api/projects")
      .then((r) => r.json())
      .then((d) => {
        const list: RecentProjectItem[] = d.projects || [];
        const best =
          list.find((p) => p.status === "ready" && p.canva_thumbnail_url) ||
          list.find((p) => p.status === "ready") ||
          list[0] ||
          null;
        setRecentProject(best);
      })
      .catch(() => {});

    fetch("/api/canva/status")
      .then((r) => r.json())
      .then((d) => {
        if (typeof d.workspace?.creditBalance === "number") {
          setCreditBalance(d.workspace.creditBalance);
        }
      })
      .catch(() => {});
  }, []);

  async function handleFilesSelected(
    files: FileList | null,
    role: "raw_input" | "reference"
  ) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded: UploadedItem[] = [];
      for (const file of Array.from(files)) {
        const item = await uploadToR2Direct(file, role);
        uploaded.push(item);
      }
      if (role === "raw_input") {
        if (contentType === "video") {
          setRawVideos((prev) => [...prev, ...uploaded]);
        } else {
          setRawPhotos((prev) => [...prev, ...uploaded]);
        }
      } else {
        setRefPhotos((prev) => [...prev, ...uploaded]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload gagal");
    } finally {
      setUploading(false);
    }
  }

  async function handleCustomBgmUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploading(true);
    setError(null);
    try {
      const mimeType = file.type || "audio/mpeg";
      const res = await fetch("/api/uploads/direct", {
        method: "POST",
        headers: {
          "Content-Type": mimeType,
          "X-File-Name": encodeURIComponent(file.name),
          "X-File-Scope": "bgm_audio",
        },
        body: file,
      });
      const text = await res.text();
      const data = JSON.parse(text);
      if (!res.ok) throw new Error(data.error || "Gagal mengunggah musik BGM");
      setBgmCustomR2Key(String(data.r2Key));
      setBgmCustomUrl(String(data.publicUrl));
      setBgmCustomName(file.name);
      setBgmPreset("custom");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload musik BGM gagal");
    } finally {
      setUploading(false);
    }
  }

  function toggleBgmPreview() {
    if (previewPlaying && previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
      setPreviewPlaying(false);
      return;
    }
    const preset = VIDEO_BGM_CATALOG.find((p) => p.id === bgmPreset);
    const url =
      bgmPreset === "custom"
        ? bgmCustomUrl
        : preset
          ? `/api/audio/${preset.fileName}`
          : null;
    if (!url) return;
    const audio = new Audio(url);
    audio.volume = 0.45;
    audio.onended = () => {
      setPreviewPlaying(false);
      previewAudioRef.current = null;
    };
    previewAudioRef.current = audio;
    void audio.play();
    setPreviewPlaying(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (contentType === "video" && rawVideos.length === 0) {
      setError("Unggah minimal 1 video mentah (MP4/MOV/WebM) terlebih dahulu.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const selectedRaw = contentType === "video" ? rawVideos : rawPhotos;
      const assets = [...selectedRaw, ...refPhotos].map(
        ({ previewUrl: _p, ...rest }) => rest
      );

      const briefPayload =
        contentType === "video"
          ? {
              topic,
              targetAudience,
              goal,
              targetDurationSec: Number(targetDurationSec),
              pacing,
              subtitleStyle,
              voiceoverMode,
              ttsVoice,
              ttsSpeed: Number(ttsSpeed),
              transitionStyle,
              bgmPreset,
              bgmCustomUrl: bgmPreset === "custom" ? bgmCustomUrl : undefined,
              bgmCustomR2Key: bgmPreset === "custom" ? bgmCustomR2Key : undefined,
              sfxEnabled,
              ctaText: ctaText || undefined,
              outputLanguage,
              additionalNotes: additionalNotes || undefined,
            }
          : {
              topic,
              targetAudience,
              goal,
              slideCount: Number(slideCount),
              ctaText: ctaText || undefined,
              outputLanguage,
              additionalNotes: additionalNotes || undefined,
            };

      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          type: contentType,
          brandKitId: brandKitId || null,
          brief: briefPayload,
          assets,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal memulai generate");
      router.push(`/projects/${data.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
      setSubmitting(false);
    }
  }

  const selectedKit = brandKits.find((b) => b.id === brandKitId);
  const selectedPal = selectedKit?.design_tokens?.palette;

  return (
    <AppShell pageTitle="Studio">
      {/* Header (Mockup #3) */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-[#14261D]">
            Studio Konten
          </h1>
          <p className="mt-1 text-sm text-[#5B6F64]">
            Dari produk jadi cerita. Buat dan kelola konten pemasaranmu di sini.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href="/brand-kits"
            className="inline-flex items-center gap-2 rounded-xl border border-[#DCE2D9] bg-white px-4 py-2.5 text-xs font-semibold text-[#14261D] transition hover:bg-[#F1F4EF]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#5B6F64]" />
            <span>Identitas brand</span>
          </Link>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-xl border border-[#DCE2D9] bg-white px-4 py-2.5 text-xs font-semibold text-[#14261D] transition hover:bg-[#F1F4EF]"
          >
            <CalendarDays className="h-3.5 w-3.5 text-[#5B6F64]" />
            <span>Riwayat konten</span>
          </Link>
        </div>
      </div>

      {/* Soft Mint Highlight Strip (Mockup #3) */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DAE7D8] bg-[#EDF4EC] px-5 py-3.5">
        <div className="flex items-center gap-3">
          <Sparkles className="h-5 w-5 shrink-0 text-[#1D7A4F]" />
          <div>
            <div className="text-xs font-bold text-[#14261D]">
              AI yang kenal produk dan gaya brand kamu.
            </div>
            <div className="text-xs text-[#4F6B5D]">
              {selectedKit
                ? `Identitas brand ${selectedKit.name} sudah terhubung. Unggah foto produk untuk mulai membuat konten.`
                : "Pilih Identitas Brand atau biarkan AI Gemini merancang gaya visual terbaik untukmu."}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs">
          {creditBalance !== null && (
            <span className="font-medium text-[#4F6B5D]">
              {creditBalance.toLocaleString("id-ID")} kredit tersisa
            </span>
          )}
          <Link
            href="/brand-kits"
            className="font-bold text-[#1D7A4F] hover:underline"
          >
            Kelola brand →
          </Link>
        </div>
      </div>

      {error && (
        <div className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {/* 2-Column Studio Grid (Mockup #3: Left Form 8 cols + Right Preview 4 cols) */}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
        {/* Left: Mulai dari produkmu */}
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)] lg:col-span-8"
        >
          <h2 className="text-base font-bold text-[#14261D]">
            Mulai dari produkmu
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7F74]">
            Pilih identitas brand, unggah foto, tentukan cerita. AI Kivo bantu
            sisanya.
          </p>

          {/* 1. Brand Kit Selector Card (styled like "Produk yang ingin dipromosikan") */}
          <div className="mt-5">
            <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
              Identitas brand / GSM yang dipakai
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E9E2] bg-[#F9FAF8] px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5E9E2] bg-white text-[#1D7A4F]">
                  <Palette className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <select
                    value={brandKitId}
                    onChange={(e) => setBrandKitId(e.target.value)}
                    className="w-full bg-transparent text-sm font-bold text-[#14261D] outline-none"
                  >
                    <option value="">
                      Biarkan AI menentukan gaya desain terbaik
                    </option>
                    {brandKits
                      .filter((b) => b.status === "ready")
                      .map((kit) => (
                        <option key={kit.id} value={kit.id}>
                          {kit.name}
                        </option>
                      ))}
                  </select>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#6B7F74]">
                    {selectedPal ? (
                      <>
                        <span className="flex items-center gap-1">
                          {[
                            selectedPal.primary,
                            selectedPal.secondary,
                            selectedPal.accent,
                          ]
                            .filter(Boolean)
                            .map((hex, i) => (
                              <span
                                key={i}
                                style={{ backgroundColor: hex }}
                                className="inline-block h-3 w-3 rounded-sm border border-black/10"
                              />
                            ))}
                        </span>
                        <span>
                          {selectedKit?.design_tokens?.typography?.headingFont ||
                            "GSM aktif"}
                        </span>
                      </>
                    ) : (
                      <span>Palet &amp; tipografi otomatis oleh Gemini AI</span>
                    )}
                  </div>
                </div>
              </div>
              <Link
                href="/brand-kits"
                className="text-xs font-semibold text-[#1D7A4F] hover:underline"
              >
                Atur GSM
              </Link>
            </div>
            <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#1D7A4F]">
              <Sparkles className="h-3 w-3" />
              <span>
                Logo PNG, palet GSM, &amp; gaya bahasa terisi otomatis ke Canva
                MCP
              </span>
            </p>
          </div>

          {/* 2. Mau buat konten apa? (3 cards — Video & Carousel keduanya AKTIF!) */}
          <div className="mt-6">
            <label className="mb-2 block text-xs font-semibold text-[#2E4338]">
              Mau buat konten apa?
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              {/* Video Pendek (Fase 2 — AKTIF!) */}
              <button
                type="button"
                onClick={() => {
                  setContentType("video");
                  setError(null);
                }}
                className={`relative rounded-xl border p-3.5 text-left transition ${
                  contentType === "video"
                    ? "border-2 border-[#1D7A4F] bg-[#EDF4EC]/60"
                    : "border-[#E5E9E2] bg-[#FAFBF9] hover:border-[#C7D2C5]"
                }`}
              >
                {contentType === "video" && (
                  <CheckCircle2 className="absolute right-3 top-3 h-4 w-4 text-[#1D7A4F]" />
                )}
                <Film
                  className={`h-4 w-4 ${contentType === "video" ? "text-[#1D7A4F]" : "text-[#5B6F64]"}`}
                />
                <div className="mt-2 text-xs font-bold text-[#14261D]">
                  Video pendek
                </div>
                <div className="mt-0.5 text-[11px] text-[#5B6F64]">
                  Reels &amp; TikTok • FFmpeg + Remotion
                </div>
              </button>

              {/* Carousel IG & TikTok (AKTIF!) */}
              <button
                type="button"
                onClick={() => {
                  setContentType("carousel");
                  setError(null);
                }}
                className={`relative rounded-xl border p-3.5 text-left transition ${
                  contentType === "carousel"
                    ? "border-2 border-[#1D7A4F] bg-[#EDF4EC]/60"
                    : "border-[#E5E9E2] bg-[#FAFBF9] hover:border-[#C7D2C5]"
                }`}
              >
                {contentType === "carousel" && (
                  <CheckCircle2 className="absolute right-3 top-3 h-4 w-4 text-[#1D7A4F]" />
                )}
                <Layers
                  className={`h-4 w-4 ${contentType === "carousel" ? "text-[#1D7A4F]" : "text-[#5B6F64]"}`}
                />
                <div className="mt-2 text-xs font-bold text-[#14261D]">
                  Carousel IG &amp; TikTok
                </div>
                <div className="mt-0.5 text-[11px] text-[#5B6F64]">
                  Slide 4:5 • Editable di Canva
                </div>
              </button>

              {/* Info: Caption otomatis */}
              <div
                title="Caption & hashtags otomatis disertakan di Video maupun Carousel"
                className="cursor-default rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] p-3.5 opacity-80"
              >
                <div className="flex items-center justify-between">
                  <FileText className="h-4 w-4 text-[#73857B]" />
                  <span className="rounded bg-[#EDF4EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#1D7A4F]">
                    Otomatis
                  </span>
                </div>
                <div className="mt-2 text-xs font-bold text-[#42584D]">
                  Caption &amp; Hashtag
                </div>
                <div className="mt-0.5 text-[11px] text-[#73857B]">
                  Langsung jadi tiap proyek
                </div>
              </div>
            </div>
          </div>

          {/* 3. Upload Bahan Mentah (Video atau Foto sesuai mode) */}
          <div className="mt-6 space-y-3">
            <label className="block text-xs font-semibold text-[#2E4338]">
              {contentType === "video"
                ? "Video mentah rekaman kamu (MP4 / MOV / WebM — bebas jumlah klipnya)"
                : "Foto produk / bahan mentah (bebas jumlahnya)"}
            </label>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#C7D2C5] bg-[#F9FAF8] px-4 py-5 text-center transition hover:border-[#1D7A4F] hover:bg-[#F2F7F1]">
              <Upload className="mb-1.5 h-5 w-5 text-[#1D7A4F]" />
              <span className="text-xs font-bold text-[#14261D]">
                {contentType === "video"
                  ? "Klik untuk unggah banyak klip video (MP4, MOV, WebM — maks 250 MB/klip)"
                  : "Klik untuk unggah banyak foto produk (JPG, PNG, WebP)"}
              </span>
              <span className="mt-0.5 text-[11px] text-[#73857B]">
                {contentType === "video"
                  ? "FFmpeg otomatis potong jeda diam & ubah ke 9:16 1080×1920 untuk Remotion"
                  : "Foto asli kamu akan langsung masuk ke slide desain Canva"}
              </span>
              <input
                type="file"
                multiple
                accept={
                  contentType === "video"
                    ? "video/mp4,video/quicktime,video/webm"
                    : "image/jpeg,image/png,image/webp"
                }
                onChange={(e) =>
                  handleFilesSelected(e.target.files, "raw_input")
                }
                className="hidden"
              />
            </label>

            {contentType === "video" && rawVideos.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {rawVideos.map((v, idx) => (
                  <div
                    key={v.r2Key}
                    className="group relative overflow-hidden rounded-xl border border-[#DCE2D9] bg-[#0B1612]"
                  >
                    <video
                      src={v.previewUrl}
                      muted
                      playsInline
                      className="aspect-video w-full object-cover opacity-90"
                    />
                    <div className="flex items-center justify-between bg-white px-2.5 py-1.5 text-[11px]">
                      <span className="truncate font-medium text-[#14261D]">
                        {v.fileName}
                      </span>
                      <span className="ml-1 shrink-0 text-[#6B7F74]">
                        {(v.sizeBytes / (1024 * 1024)).toFixed(1)}MB
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setRawVideos((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="absolute right-1.5 top-1.5 rounded-full bg-[#14261D]/80 p-1 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {contentType === "carousel" && rawPhotos.length > 0 && (
              <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-6">
                {rawPhotos.map((p, idx) => (
                  <div
                    key={p.r2Key}
                    className="group relative aspect-square overflow-hidden rounded-xl border border-[#DCE2D9] bg-white"
                  >
                    <img
                      src={p.previewUrl}
                      alt={p.fileName}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setRawPhotos((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute right-1 top-1 rounded-full bg-[#14261D]/80 p-1 text-white opacity-90 hover:bg-[#14261D]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-[#DCE2D9] bg-[#FAFBF9] px-3.5 py-2.5 text-xs text-[#5B6F64] transition hover:border-[#1D7A4F]">
              <span className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-[#73857B]" />
                {refPhotos.length > 0
                  ? `${refPhotos.length} referensi terunggah — klik untuk tambah`
                  : contentType === "video"
                    ? "Tambah video/gambar referensi ritme (Opsional, bisa >1)"
                    : "Tambah contoh carousel panutan (Opsional — untuk acuan gaya)"}
              </span>
              <span className="font-semibold text-[#1D7A4F]">Pilih file</span>
              <input
                type="file"
                multiple
                accept={
                  contentType === "video"
                    ? "video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp"
                    : "image/jpeg,image/png,image/webp"
                }
                onChange={(e) =>
                  handleFilesSelected(e.target.files, "reference")
                }
                className="hidden"
              />
            </label>

            {uploading && (
              <div className="flex items-center gap-2 text-xs font-medium text-[#1D7A4F]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Mengunggah media ke Cloudflare R2...</span>
              </div>
            )}
          </div>

          {/* 4. Detail Cerita & Brief (Mockup #3 layout) */}
          <div className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Judul proyek konten
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: 5 Tips Biar Sepatu Gak Bau"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Tujuan konten
                </label>
                <select
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                >
                  <option value="edukasi">Edukasi / Value</option>
                  <option value="soft_selling">Perkenalkan produk / Promo</option>
                  <option value="storytelling">Storytelling</option>
                  <option value="tips_listicle">Tips / Listicle</option>
                  <option value="awareness">Brand Awareness</option>
                </select>
              </div>
            </div>

            {contentType === "video" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Target durasi ({targetDurationSec} detik)
                  </label>
                  <input
                    type="range"
                    min={10}
                    max={60}
                    step={5}
                    value={targetDurationSec}
                    onChange={(e) =>
                      setTargetDurationSec(Number(e.target.value))
                    }
                    className="mt-2.5 w-full accent-[#1D7A4F]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Ritme / Pacing
                  </label>
                  <select
                    value={pacing}
                    onChange={(e) =>
                      setPacing(
                        e.target.value as
                          | "fast_tiktok"
                          | "balanced_reels"
                          | "calm_story"
                      )
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                  >
                    <option value="fast_tiktok">Cepat ala TikTok</option>
                    <option value="balanced_reels">Seimbang Reels</option>
                    <option value="calm_story">Santai Storytelling</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Gaya Subtitle
                  </label>
                  <select
                    value={subtitleStyle}
                    onChange={(e) =>
                      setSubtitleStyle(
                        e.target.value as
                          | "bold_pill"
                          | "kinetic_pop"
                          | "minimal_editorial"
                      )
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                  >
                    <option value="bold_pill">Bold Pill (Kontras)</option>
                    <option value="kinetic_pop">Kinetic Pop (TikTok)</option>
                    <option value="minimal_editorial">Minimal Editorial</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Mode Suara / TTS (Gratis)
                  </label>
                  <select
                    value={voiceoverMode}
                    onChange={(e) =>
                      setVoiceoverMode(
                        e.target.value as
                          | "auto"
                          | "always_tts"
                          | "original_only"
                      )
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                  >
                    <option value="auto">
                      Otomatis (TTS jika B-Roll / tanpa bicara)
                    </option>
                    <option value="always_tts">
                      Selalu AI Voiceover (TTS)
                    </option>
                    <option value="original_only">Audio Asli Klip Saja</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Suara Narator AI
                  </label>
                  <select
                    value={ttsVoice}
                    disabled={voiceoverMode === "original_only"}
                    onChange={(e) =>
                      setTtsVoice(
                        e.target.value as
                          | "id_female"
                          | "id_male"
                          | "en_female"
                          | "en_male"
                      )
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white disabled:opacity-50"
                  >
                    <option value="id_female">Gadis — Wanita ID Natural</option>
                    <option value="id_male">Ardi — Pria ID Santai</option>
                    <option value="en_female">Ava — English Female</option>
                    <option value="en_male">Andrew — English Male</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Kecepatan Narasi ({ttsSpeed.toFixed(2)}×)
                  </label>
                  <select
                    value={String(ttsSpeed)}
                    disabled={voiceoverMode === "original_only"}
                    onChange={(e) => setTtsSpeed(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white disabled:opacity-50"
                  >
                    <option value="0.95">0.95× (Santai)</option>
                    <option value="1">1.00× (Normal)</option>
                    <option value="1.08">1.08× (Reels / TikTok)</option>
                    <option value="1.15">1.15× (Cepat &amp; Dinamis)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Transisi Antar Klip
                  </label>
                  <select
                    value={transitionStyle}
                    onChange={(e) =>
                      setTransitionStyle(e.target.value as VideoTransitionStyle)
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                  >
                    <option value="auto_mix">Dinamis Otomatis (Mix)</option>
                    <option value="slide">Slide Geser Halus</option>
                    <option value="fade">Crossfade Sinematik</option>
                    <option value="wipe">Wipe Sapu Cepat</option>
                    <option value="flip">Flip 3D Dinamis</option>
                    <option value="none">Hard Cut (Tanpa Transisi)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Musik Latar (BGM)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={bgmPreset}
                      onChange={(e) => {
                        if (previewAudioRef.current) {
                          previewAudioRef.current.pause();
                          previewAudioRef.current = null;
                          setPreviewPlaying(false);
                        }
                        setBgmPreset(e.target.value as VideoBgmPreset);
                      }}
                      className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                    >
                      {VIDEO_BGM_CATALOG.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                      <option value="none">Tanpa Musik Latar</option>
                      {bgmCustomUrl && (
                        <option value="custom">
                          Kustom: {bgmCustomName || "Musik Upload"}
                        </option>
                      )}
                    </select>
                    {bgmPreset !== "none" && (
                      <button
                        type="button"
                        onClick={toggleBgmPreview}
                        title={previewPlaying ? "Hentikan preview" : "Dengar preview BGM"}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#1D7A4F] hover:bg-[#EDF4EC]"
                      >
                        {previewPlaying ? (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current" />
                        )}
                      </button>
                    )}
                    <label
                      title="Upload file musik MP3/WAV sendiri"
                      className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#5B6F64] hover:border-[#1D7A4F] hover:text-[#1D7A4F]"
                    >
                      <Music className="h-4 w-4" />
                      <input
                        type="file"
                        accept="audio/mpeg,audio/mp3,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a"
                        className="hidden"
                        onChange={(e) => handleCustomBgmUpload(e.target.files)}
                      />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Sound Effects (SFX)
                  </label>
                  <button
                    type="button"
                    onClick={() => setSfxEnabled((v) => !v)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition ${
                      sfxEnabled
                        ? "border-[#1D7A4F] bg-[#EDF4EC] text-[#165A3A]"
                        : "border-[#DCE2D9] bg-[#F9FAF8] text-[#5B6F64]"
                    }`}
                  >
                    <span>Whoosh, Pop &amp; Chime</span>
                    <span className="text-xs font-bold">
                      {sfxEnabled ? "AKTIF" : "MATI"}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Jumlah slide ({slideCount} slide)
                  </label>
                  <input
                    type="range"
                    min={3}
                    max={10}
                    value={slideCount}
                    onChange={(e) => setSlideCount(Number(e.target.value))}
                    className="mt-2.5 w-full accent-[#1D7A4F]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Bahasa
                  </label>
                  <select
                    value={outputLanguage}
                    onChange={(e) =>
                      setOutputLanguage(e.target.value as "id" | "en")
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                  >
                    <option value="id">Indonesia (Natural)</option>
                    <option value="en">English</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Ajakan / CTA (opsional)
                  </label>
                  <input
                    value={ctaText}
                    onChange={(e) => setCtaText(e.target.value)}
                    placeholder="Contoh: Coba Sekarang"
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                Ceritakan idemu / Brief konten
              </label>
              <textarea
                required
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Contoh: Sepatu kotor bukan alasan batal nongkrong. Bagikan 5 tips simpel biar sepatu gak bau seharian dan tutup dengan rekomendasi Kickbrite!"
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Target audiens
                </label>
                <input
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Gaya bahasa / catatan tambahan (opsional)
                </label>
                <input
                  value={additionalNotes}
                  onChange={(e) => setAdditionalNotes(e.target.value)}
                  placeholder="Contoh: Hangat & natural, pakai sapaan 'kamu'"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
            </div>
          </div>

          {/* Bottom Bar inside Form Card (EXACTLY like Mockup #3) */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#EFF2EC] pt-5">
            <span className="text-xs font-medium text-[#73857B]">
              {contentType === "video"
                ? "Menggunakan 3 kredit AI • FFmpeg + Gemini + Remotion"
                : "Menggunakan 1 kredit AI • Gemini 4 Hydrogen + Canva MCP"}
            </span>
            <button
              type="submit"
              disabled={submitting || uploading}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#16633F] disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>
                {contentType === "video"
                  ? "Buat Video dengan AI"
                  : "Buat dengan AI"}
              </span>
            </button>
          </div>
        </form>

        {/* Right: Ide yang siap kamu lanjutkan (Mockup #3) */}
        <aside className="rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)] lg:col-span-4">
          <h2 className="text-base font-bold text-[#14261D]">
            Ide yang siap kamu lanjutkan
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7F74]">
            Hasil terbaru dari Studio Kontenmu
          </p>

          {recentProject ? (
            <div className="mt-4">
              <div className="relative overflow-hidden rounded-xl border border-[#E5E9E2] bg-[#F6F7F4]">
                {recentProject.canva_thumbnail_url ? (
                  <img
                    src={recentProject.canva_thumbnail_url}
                    alt={recentProject.title}
                    className="aspect-[4/3] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[4/3] flex-col items-center justify-center text-[#73857B]">
                    <Layers className="mb-1.5 h-6 w-6 text-[#1D7A4F]" />
                    <span className="text-xs">Preview Canva</span>
                  </div>
                )}
                <span className="absolute left-2.5 top-2.5 rounded-full bg-[#133827]/85 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                  {recentProject.type === "video"
                    ? "Video • Remotion"
                    : "Carousel • Canva"}
                </span>
              </div>

              <div className="mt-3.5">
                <span className="inline-block rounded-full bg-[#EDF4EC] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D7A4F]">
                  {recentProject.status === "ready"
                    ? "Siap ditinjau"
                    : recentProject.status}
                </span>
                <h3 className="mt-2 text-base font-bold leading-snug text-[#14261D]">
                  {recentProject.title}
                </h3>
                {recentProject.caption && (
                  <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[#5B6F64]">
                    {recentProject.caption}
                  </p>
                )}
                <p className="mt-2 text-[11px] text-[#85968C]">
                  Instagram &amp; TikTok •{" "}
                  {new Date(recentProject.created_at).toLocaleDateString(
                    "id-ID",
                    { day: "numeric", month: "short", year: "numeric" }
                  )}
                </p>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                <Link
                  href={`/projects/${recentProject.id}`}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DCE2D9] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#14261D] transition hover:bg-[#F6F7F4]"
                >
                  <PencilLine className="h-3.5 w-3.5 text-[#5B6F64]" />
                  <span>Tinjau</span>
                </Link>
                <a
                  href={`/api/projects/${recentProject.id}/download-zip`}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DCE2D9] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#14261D] transition hover:bg-[#F6F7F4]"
                >
                  <Download className="h-3.5 w-3.5 text-[#5B6F64]" />
                  <span>Unduh</span>
                </a>
                {recentProject.canva_edit_url ? (
                  <a
                    href={recentProject.canva_edit_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DCE2D9] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#1D7A4F] transition hover:bg-[#EDF4EC]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Canva</span>
                  </a>
                ) : (
                  <Link
                    href={`/projects/${recentProject.id}`}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#DCE2D9] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#14261D] hover:bg-[#F6F7F4]"
                  >
                    <span>Buka</span>
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-dashed border-[#D8E0D5] bg-[#F9FAF8] p-6 text-center">
              <Sparkles className="mx-auto mb-2 h-6 w-6 text-[#1D7A4F]" />
              <p className="text-xs font-semibold text-[#14261D]">
                Belum ada proyek siap ditinjau
              </p>
              <p className="mt-1 text-[11px] text-[#6B7F74]">
                Setelah kamu klik &ldquo;Buat dengan AI&rdquo;, hasil carousel
                terbarumu akan tampil di sini.
              </p>
            </div>
          )}

          {/* Soft Mint Reassurance Box (EXACTLY like Mockup #3!) */}
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#DAE7D8] bg-[#EDF4EC] p-3.5 text-[11.5px] leading-relaxed text-[#2D5240]">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D7A4F]" />
            <span>
              Konten bisa kamu edit langsung di Canva sebelum dibagikan. Cerita
              brand tetap di tanganmu.
            </span>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}
