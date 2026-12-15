"use client";

import { useRef, useState } from "react";
import { Player } from "@remotion/player";
import {
  Download,
  RefreshCw,
  Save,
  Copy,
  Check,
  Loader2,
  Film,
  Sparkles,
  Volume2,
  VolumeX,
  Plus,
  Trash2,
  Music,
  Play,
  Square,
  Upload,
} from "lucide-react";
import {
  DEFAULT_VIDEO_AUDIO_MIX,
  DEFAULT_VIDEO_VOICEOVER,
  VIDEO_BGM_CATALOG,
  type VideoBgmPreset,
  type VideoBlueprint,
  type VideoTransitionStyle,
  type VideoTtsVoice,
  computeVideoDurationSec,
  computeVideoTotalFrames,
  sanitizeVideoBlueprint,
} from "@studio/shared";
import { KivoShortVideo } from "@studio/video-templates";

interface VideoStudioViewProps {
  projectId: string;
  initialBlueprint: VideoBlueprint | null;
  outputVideoUrl: string | null;
  outputVideoSizeBytes?: number | null;
  isBusy: boolean;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string | null) => void;
}

export function VideoStudioView({
  projectId,
  initialBlueprint,
  outputVideoUrl,
  outputVideoSizeBytes,
  isBusy,
  onRefresh,
  onNotice,
}: VideoStudioViewProps) {
  const [blueprint, setBlueprint] = useState<VideoBlueprint | null>(
    initialBlueprint ? sanitizeVideoBlueprint(initialBlueprint) : null
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [bgmPreviewPlaying, setBgmPreviewPlaying] = useState(false);
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);

  if (!blueprint) {
    return (
      <div className="mt-6 rounded-2xl border border-dashed border-[#D8E0D5] bg-white p-10 text-center">
        <Film className="mx-auto mb-2.5 h-8 w-8 text-[#1D7A4F]" />
        <p className="text-sm font-bold text-[#14261D]">
          Menunggu AI Video Director menyusun timeline...
        </p>
        <p className="mt-1 text-xs text-[#6B7F74]">
          Live Remotion Player &amp; editor subtitle akan muncul otomatis begitu
          analisis FFmpeg &amp; Gemini selesai.
        </p>
      </div>
    );
  }

  const safeBp = sanitizeVideoBlueprint(blueprint);
  const voiceover = safeBp.voiceover ?? DEFAULT_VIDEO_VOICEOVER;
  const audioMix = safeBp.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX;
  const transitionStyle: VideoTransitionStyle =
    safeBp.transitionStyle ?? "auto_mix";
  const totalFrames = computeVideoTotalFrames(safeBp);
  const totalSec = computeVideoDurationSec(safeBp);

  function stopBgmPreview() {
    if (bgmAudioRef.current) {
      bgmAudioRef.current.pause();
      bgmAudioRef.current = null;
    }
    setBgmPreviewPlaying(false);
  }

  function toggleBgmPreview() {
    if (bgmPreviewPlaying) {
      stopBgmPreview();
      return;
    }
    const preset = VIDEO_BGM_CATALOG.find((p) => p.id === audioMix.bgmPreset);
    const url =
      audioMix.bgmPreset === "custom"
        ? audioMix.bgmCustomUrl
        : preset
          ? `/api/audio/${preset.fileName}`
          : null;
    if (!url) return;
    const audio = new Audio(url);
    audio.volume = Math.max(0.25, audioMix.bgmVolume);
    audio.onended = () => stopBgmPreview();
    bgmAudioRef.current = audio;
    void audio.play();
    setBgmPreviewPlaying(true);
  }

  async function handleUploadCustomBgm(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploadingBgm(true);
    onNotice(null);
    try {
      const res = await fetch("/api/uploads/direct", {
        method: "POST",
        headers: {
          "Content-Type": file.type || "audio/mpeg",
          "X-File-Name": encodeURIComponent(file.name),
          "X-File-Scope": "bgm_audio",
        },
        body: file,
      });
      const text = await res.text();
      const data = JSON.parse(text);
      if (!res.ok) throw new Error(data.error || "Gagal upload musik BGM");
      stopBgmPreview();
      setBlueprint((prev) =>
        prev
          ? {
              ...prev,
              audioMix: {
                ...(prev.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                bgmPreset: "custom",
                bgmCustomUrl: String(data.publicUrl),
                bgmCustomR2Key: String(data.r2Key),
              },
            }
          : prev
      );
      onNotice(
        `Musik BGM "${file.name}" siap diputar di Live Player! Klik Simpan Edit atau Export Ulang ($0) untuk menyimpannya.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Upload musik BGM gagal");
    } finally {
      setUploadingBgm(false);
    }
  }

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function saveBlueprint(): Promise<boolean> {
    const res = await fetch(`/api/projects/${projectId}/blueprint`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(safeBp),
    });
    if (!res.ok) {
      const j = await res.json();
      throw new Error(j.error || "Gagal menyimpan perubahan video");
    }
    return true;
  }

  async function handleSaveOnly() {
    setBusyAction("save");
    onNotice(null);
    try {
      await saveBlueprint();
      onNotice("Perubahan hook, subtitle, & timeline berhasil disimpan!");
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRerenderVideo() {
    setBusyAction("rerender");
    onNotice(null);
    try {
      await saveBlueprint();
      const res = await fetch(`/api/projects/${projectId}/rerender`, {
        method: "POST",
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Gagal memulai export ulang MP4");
      onNotice(
        "Remotion sedang merender ulang MP4 1080×1920 sesuai editanmu ($0 biaya AI)..."
      );
      await onRefresh();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Gagal export ulang");
    } finally {
      setBusyAction(null);
    }
  }

  const sizeMb =
    outputVideoSizeBytes && outputVideoSizeBytes > 0
      ? `${(outputVideoSizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : null;

  return (
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
      {/* LEFT: Live 9:16 Remotion Player + Export Controls */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="mb-3 flex items-center justify-between">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF4EC] px-2.5 py-1 text-[11px] font-bold text-[#1D7A4F]">
              <Sparkles className="h-3 w-3" />
              <span>Live Remotion Player</span>
            </div>
            <span className="text-xs font-semibold text-[#5B6F64]">
              9:16 • {totalSec.toFixed(1)} detik • {safeBp.fps}fps
            </span>
          </div>

          <div className="mx-auto max-w-[320px] overflow-hidden rounded-2xl border border-[#DCE2D9] bg-[#0B1612] shadow-md">
            <Player
              component={KivoShortVideo}
              inputProps={{ blueprint: safeBp }}
              durationInFrames={totalFrames}
              fps={safeBp.fps}
              compositionWidth={safeBp.width}
              compositionHeight={safeBp.height}
              controls
              loop
              style={{ width: "100%", aspectRatio: "9 / 16" }}
            />
          </div>

          <p className="mt-3 text-center text-[11px] text-[#6B7F74]">
            Edit teks hook, subtitle, atau gaya di sebelah kanan — preview di
            atas langsung berubah instan tanpa menunggu render!
          </p>

          <div className="mt-4 space-y-2.5">
            {outputVideoUrl && (
              <a
                href={
                  outputVideoUrl.startsWith("/api/media/")
                    ? `${outputVideoUrl}?download=1`
                    : outputVideoUrl
                }
                download
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D7A4F] px-4 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-[#16633F]"
              >
                <Download className="h-4 w-4" />
                <span>
                  Download MP4 Final 1080×1920{sizeMb ? ` (${sizeMb})` : ""}
                </span>
              </a>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyAction !== null || isBusy}
                onClick={handleSaveOnly}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE2D9] bg-white px-3 py-2.5 text-xs font-semibold text-[#14261D] transition hover:bg-[#F6F7F4] disabled:opacity-60"
              >
                {busyAction === "save" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D7A4F]" />
                ) : (
                  <Save className="h-3.5 w-3.5 text-[#1D7A4F]" />
                )}
                <span>Simpan Edit</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null || isBusy}
                onClick={handleRerenderVideo}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] px-3 py-2.5 text-xs font-bold text-[#1D7A4F] transition hover:bg-[#E1EFE0] disabled:opacity-60"
              >
                {busyAction === "rerender" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Export Ulang ($0)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Caption & Hashtags */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#14261D]">
              Caption Reels &amp; TikTok
            </h3>
            <button
              type="button"
              onClick={() =>
                copyText(
                  "caption",
                  [safeBp.caption, "", safeBp.hashtags.join(" ")].join("\n").trim()
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCE2D9] bg-[#FAFBF9] px-2.5 py-1 text-xs font-semibold text-[#14261D] hover:bg-[#EDF4EC] hover:text-[#1D7A4F]"
            >
              {copiedKey === "caption" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#1D7A4F]" /> Tersalin
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy
                </>
              )}
            </button>
          </div>
          <textarea
            rows={5}
            value={safeBp.caption}
            onChange={(e) =>
              setBlueprint((prev) =>
                prev ? { ...prev, caption: e.target.value } : prev
              )
            }
            className="mt-3 w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] p-3 text-xs leading-relaxed text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {safeBp.hashtags.map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-[#EDF4EC] px-2 py-0.5 text-[11px] font-medium text-[#1D7A4F]"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* RIGHT: Voiceover TTS, Hook, Subtitle Style, Timed Captions, & Clips Timeline */}
      <div className="space-y-5 lg:col-span-7">
        {/* 0. Suara Narator AI (Edge Neural TTS — $0) */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#14261D]">
                Suara Narator AI (Edge Neural TTS • Gratis)
              </h2>
              <p className="text-[11px] text-[#6B7F74]">
                Otomatis membacakan semua baris subtitle &amp; menyinkronkan
                timing layar ke ucapan narator.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setBlueprint((prev) =>
                  prev
                    ? {
                        ...prev,
                        voiceover: {
                          ...(prev.voiceover ?? DEFAULT_VIDEO_VOICEOVER),
                          enabled: !(prev.voiceover?.enabled ?? false),
                          mode: !(prev.voiceover?.enabled ?? false)
                            ? "always_tts"
                            : "original_only",
                        },
                      }
                    : prev
                )
              }
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                voiceover.enabled
                  ? "bg-[#1D7A4F] text-white"
                  : "border border-[#DCE2D9] bg-[#F9FAF8] text-[#5B6F64]"
              }`}
            >
              {voiceover.enabled ? "Voiceover: AKTIF" : "Voiceover: NONAKTIF"}
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Karakter Suara
              </label>
              <select
                value={voiceover.voice}
                disabled={!voiceover.enabled}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          voiceover: {
                            ...(prev.voiceover ?? DEFAULT_VIDEO_VOICEOVER),
                            voice: e.target.value as VideoTtsVoice,
                          },
                        }
                      : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-medium text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white disabled:opacity-50"
              >
                <option value="id_female">Gadis — Wanita ID Natural</option>
                <option value="id_male">Ardi — Pria ID Santai</option>
                <option value="en_female">Ava — English Female</option>
                <option value="en_male">Andrew — English Male</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Kecepatan Bicara
              </label>
              <select
                value={String(voiceover.speed)}
                disabled={!voiceover.enabled}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          voiceover: {
                            ...(prev.voiceover ?? DEFAULT_VIDEO_VOICEOVER),
                            speed: Number(e.target.value),
                          },
                        }
                      : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-medium text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white disabled:opacity-50"
              >
                <option value="0.95">0.95× (Santai)</option>
                <option value="1">1.00× (Normal)</option>
                <option value="1.08">1.08× (Reels / TikTok)</option>
                <option value="1.15">1.15× (Cepat &amp; Dinamis)</option>
              </select>
            </div>
          </div>

          <p className="mt-2.5 text-[11px] text-[#5B6F64]">
            Tip: Setelah mengubah teks subtitle atau karakter suara, klik{" "}
            <strong className="text-[#1D7A4F]">Export Ulang ($0)</strong> untuk
            menghasilkan audio TTS &amp; MP4 baru.
          </p>
        </div>

        {/* 0B. Transisi Video, Background Music (BGM), & Sound Effects (SFX) */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#14261D]">
                Transisi Video, Musik Latar (BGM), &amp; Sound Effects
              </h2>
              <p className="text-[11px] text-[#6B7F74]">
                Perubahan langsung aktif instan di Live Remotion Player — BGM
                otomatis meredup (auto-ducking) saat narator berbicara.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setBlueprint((prev) =>
                  prev
                    ? {
                        ...prev,
                        audioMix: {
                          ...(prev.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                          sfxEnabled: !(prev.audioMix?.sfxEnabled ?? true),
                        },
                      }
                    : prev
                )
              }
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                audioMix.sfxEnabled
                  ? "bg-[#133827] text-[#B9F36B]"
                  : "border border-[#DCE2D9] bg-[#F9FAF8] text-[#5B6F64]"
              }`}
            >
              {audioMix.sfxEnabled ? "SFX: AKTIF" : "SFX: MATI"}
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Gaya Transisi Antar Klip
              </label>
              <select
                value={transitionStyle}
                onChange={(e) => {
                  const val = e.target.value as VideoTransitionStyle;
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          transitionStyle: val,
                          transitionDurationSec: val === "none" ? 0 : 0.35,
                        }
                      : prev
                  );
                }}
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-medium text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
              >
                <option value="auto_mix">Dinamis Otomatis (Slide + Fade + Wipe)</option>
                <option value="slide">Slide Geser Halus</option>
                <option value="fade">Crossfade Sinematik</option>
                <option value="wipe">Wipe Sapu Cepat</option>
                <option value="flip">Flip 3D Dinamis</option>
                <option value="none">Hard Cut (Tanpa Transisi)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Musik Latar (BGM Bebas Royalti)
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={audioMix.bgmPreset}
                  onChange={(e) => {
                    stopBgmPreview();
                    setBlueprint((prev) =>
                      prev
                        ? {
                            ...prev,
                            audioMix: {
                              ...(prev.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                              bgmPreset: e.target.value as VideoBgmPreset,
                            },
                          }
                        : prev
                    );
                  }}
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-medium text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                >
                  {VIDEO_BGM_CATALOG.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                  <option value="none">Tanpa Musik Latar</option>
                  {audioMix.bgmCustomUrl && (
                    <option value="custom">Musik Kustom (Upload)</option>
                  )}
                </select>
                {audioMix.bgmPreset !== "none" && (
                  <button
                    type="button"
                    onClick={toggleBgmPreview}
                    title={bgmPreviewPlaying ? "Stop preview" : "Dengar preview BGM"}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#1D7A4F] hover:bg-[#EDF4EC]"
                  >
                    {bgmPreviewPlaying ? (
                      <Square className="h-3 w-3 fill-current" />
                    ) : (
                      <Play className="h-3 w-3 fill-current" />
                    )}
                  </button>
                )}
                <label
                  title="Upload musik MP3/WAV sendiri"
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#5B6F64] hover:border-[#1D7A4F] hover:text-[#1D7A4F]"
                >
                  {uploadingBgm ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D7A4F]" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <input
                    type="file"
                    accept="audio/mpeg,audio/mp3,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a"
                    className="hidden"
                    onChange={(e) => handleUploadCustomBgm(e.target.files)}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="mt-3.5 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[#2E4338]">
                <span className="flex items-center gap-1">
                  <Music className="h-3 w-3 text-[#1D7A4F]" /> Volume BGM
                </span>
                <span>{Math.round(audioMix.bgmVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.6}
                step={0.02}
                disabled={audioMix.bgmPreset === "none"}
                value={audioMix.bgmVolume}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          audioMix: {
                            ...(prev.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                            bgmVolume: Number(e.target.value),
                          },
                        }
                      : prev
                  )
                }
                className="w-full accent-[#1D7A4F] disabled:opacity-40"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[#2E4338]">
                <span>Volume Sound Effects (Whoosh, Pop, Chime)</span>
                <span>{Math.round(audioMix.sfxVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.8}
                step={0.05}
                disabled={!audioMix.sfxEnabled}
                value={audioMix.sfxVolume}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          audioMix: {
                            ...(prev.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                            sfxVolume: Number(e.target.value),
                          },
                        }
                      : prev
                  )
                }
                className="w-full accent-[#1D7A4F] disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        {/* 1. Hook & Subtitle Style */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <h2 className="text-sm font-bold text-[#14261D]">
            Hook Pembuka, CTA, &amp; Gaya Subtitle
          </h2>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {(
              [
                ["bold_pill", "Bold Pill", "Kapsul gelap + aksen GSM"],
                ["kinetic_pop", "Kinetic Pop", "Kapital besar ala TikTok"],
                ["minimal_editorial", "Minimal Editorial", "Kartu putih bersih"],
              ] as const
            ).map(([val, label, desc]) => {
              const active = safeBp.subtitleStyle === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() =>
                    setBlueprint((prev) =>
                      prev ? { ...prev, subtitleStyle: val } : prev
                    )
                  }
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-[#1D7A4F] bg-[#EDF4EC]/70"
                      : "border-[#E5E9E2] bg-[#FAFBF9] hover:border-[#C7D2C5]"
                  }`}
                >
                  <div className="text-xs font-bold text-[#14261D]">
                    {label}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6B7F74]">
                    {desc}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Label Hook (Eyebrow)
              </label>
              <input
                value={safeBp.hookOverlay.eyebrow || ""}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          hookOverlay: {
                            ...prev.hookOverlay,
                            eyebrow: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Headline Hook (3 detik pertama)
              </label>
              <input
                value={safeBp.hookOverlay.headline}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          hookOverlay: {
                            ...prev.hookOverlay,
                            headline: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-bold text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Judul Penutup (CTA)
              </label>
              <input
                value={safeBp.ctaOverlay.headline || ""}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          ctaOverlay: {
                            ...prev.ctaOverlay,
                            headline: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                Tombol CTA Penutup
              </label>
              <input
                value={safeBp.ctaOverlay.buttonLabel}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          ctaOverlay: {
                            ...prev.ctaOverlay,
                            buttonLabel: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-semibold text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>
          </div>
        </div>

        {/* 2. Timed Subtitles Editor */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#14261D]">
                Subtitle Layar ({safeBp.captions.length} baris)
              </h2>
              <p className="text-[11px] text-[#6B7F74]">
                Ubah teks atau kata sorotan (highlight) kapan saja
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setBlueprint((prev) => {
                  if (!prev) return prev;
                  const lastEnd =
                    prev.captions[prev.captions.length - 1]?.endSec ?? 0;
                  const startSec = Number(
                    Math.min(Math.max(0, totalSec - 2), lastEnd).toFixed(1)
                  );
                  const endSec = Number(
                    Math.min(totalSec, startSec + 2).toFixed(1)
                  );
                  return {
                    ...prev,
                    captions: [
                      ...prev.captions,
                      {
                        id: `cap-${Date.now()}`,
                        startSec,
                        endSec,
                        text: "Teks subtitle baru",
                        highlightWord: "",
                      },
                    ],
                  };
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#D4E4D3] bg-[#EDF4EC] px-2.5 py-1 text-[11px] font-semibold text-[#1D7A4F] hover:bg-[#E1EFE0]"
            >
              <Plus className="h-3 w-3" /> Tambah Baris
            </button>
          </div>

          <div className="mt-3 max-h-72 space-y-2.5 overflow-y-auto pr-1">
            {safeBp.captions.map((cap, idx) => (
              <div
                key={cap.id}
                className="grid items-center gap-2 rounded-xl border border-[#ECEFE9] bg-[#F9FAF8] p-2.5 sm:grid-cols-12"
              >
                <div className="flex items-center gap-1 text-[11px] font-mono text-[#5B6F64] sm:col-span-3">
                  <input
                    type="number"
                    step="0.2"
                    min={0}
                    value={cap.startSec}
                    onChange={(e) =>
                      setBlueprint((prev) => {
                        if (!prev) return prev;
                        const captions = prev.captions.map((c, i) =>
                          i === idx
                            ? { ...c, startSec: Number(e.target.value) }
                            : c
                        );
                        return { ...prev, captions };
                      })
                    }
                    className="w-14 rounded-lg border border-[#DCE2D9] bg-white px-1.5 py-1 text-center text-[11px]"
                  />
                  <span>–</span>
                  <input
                    type="number"
                    step="0.2"
                    min={0.4}
                    value={cap.endSec}
                    onChange={(e) =>
                      setBlueprint((prev) => {
                        if (!prev) return prev;
                        const captions = prev.captions.map((c, i) =>
                          i === idx
                            ? { ...c, endSec: Number(e.target.value) }
                            : c
                        );
                        return { ...prev, captions };
                      })
                    }
                    className="w-14 rounded-lg border border-[#DCE2D9] bg-white px-1.5 py-1 text-center text-[11px]"
                  />
                </div>
                <input
                  value={cap.text}
                  onChange={(e) =>
                    setBlueprint((prev) => {
                      if (!prev) return prev;
                      const captions = prev.captions.map((c, i) =>
                        i === idx ? { ...c, text: e.target.value } : c
                      );
                      return { ...prev, captions };
                    })
                  }
                  className="rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#14261D] sm:col-span-6"
                />
                <input
                  value={cap.highlightWord || ""}
                  placeholder="Kata sorotan"
                  onChange={(e) =>
                    setBlueprint((prev) => {
                      if (!prev) return prev;
                      const captions = prev.captions.map((c, i) =>
                        i === idx ? { ...c, highlightWord: e.target.value } : c
                      );
                      return { ...prev, captions };
                    })
                  }
                  className="rounded-lg border border-[#DCE2D9] bg-white px-2 py-1.5 text-[11px] text-[#1D7A4F] sm:col-span-2"
                />
                <button
                  type="button"
                  onClick={() =>
                    setBlueprint((prev) =>
                      prev
                        ? {
                            ...prev,
                            captions: prev.captions.filter((_, i) => i !== idx),
                          }
                        : prev
                    )
                  }
                  className="flex justify-center rounded-lg p-1.5 text-[#85968C] hover:bg-red-50 hover:text-red-600 sm:col-span-1"
                  title="Hapus baris"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 3. Clips Timeline */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <h2 className="text-sm font-bold text-[#14261D]">
            Urutan Klip Timeline ({safeBp.clips.length} segmen)
          </h2>
          <div className="mt-3 space-y-2.5">
            {safeBp.clips.map((clip, idx) => (
              <div
                key={clip.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEFE9] bg-[#F9FAF8] px-3.5 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#133827] text-[11px] font-bold text-[#B9F36B]">
                    {idx + 1}
                  </span>
                  <div>
                    <div className="text-xs font-bold capitalize text-[#14261D]">
                      {clip.clipRole.replace("_", " ")}
                    </div>
                    <div className="text-[11px] text-[#6B7F74]">
                      Potong {clip.trimStartSec}s → {clip.trimEndSec}s (
                      {(clip.trimEndSec - clip.trimStartSec).toFixed(1)} dtk)
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={clip.overlayBadge || ""}
                    placeholder="Badge (mis. STEP 1)"
                    onChange={(e) =>
                      setBlueprint((prev) => {
                        if (!prev) return prev;
                        const clips = prev.clips.map((c, i) =>
                          i === idx ? { ...c, overlayBadge: e.target.value } : c
                        );
                        return { ...prev, clips };
                      })
                    }
                    className="w-32 rounded-lg border border-[#DCE2D9] bg-white px-2 py-1 text-[11px] text-[#14261D]"
                  />
                  <select
                    value={clip.zoomEffect}
                    onChange={(e) =>
                      setBlueprint((prev) => {
                        if (!prev) return prev;
                        const clips = prev.clips.map((c, i) =>
                          i === idx
                            ? {
                                ...c,
                                zoomEffect: e.target.value as
                                  | "none"
                                  | "slow_zoom_in"
                                  | "slow_zoom_out",
                              }
                            : c
                        );
                        return { ...prev, clips };
                      })
                    }
                    className="rounded-lg border border-[#DCE2D9] bg-white px-2 py-1 text-[11px] text-[#14261D]"
                  >
                    <option value="none">Zoom: Diam</option>
                    <option value="slow_zoom_in">Zoom In Halus</option>
                    <option value="slow_zoom_out">Zoom Out Halus</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setBlueprint((prev) => {
                        if (!prev) return prev;
                        const clips = prev.clips.map((c, i) =>
                          i === idx ? { ...c, muted: !c.muted } : c
                        );
                        return { ...prev, clips };
                      })
                    }
                    title={clip.muted ? "Audio dibisukan" : "Audio aktif"}
                    className={`rounded-lg border p-1.5 ${
                      clip.muted
                        ? "border-[#DCE2D9] bg-white text-[#85968C]"
                        : "border-[#CBE0CA] bg-[#EDF4EC] text-[#1D7A4F]"
                    }`}
                  >
                    {clip.muted ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
