"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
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
  Pause,
  Square,
  Upload,
  SkipBack,
  SkipForward,
  Scissors,
  Type,
  Sliders,
  FileText,
  ArrowLeft,
  ArrowRight,
  Mic,
  Zap,
} from "lucide-react";
import {
  DEFAULT_VIDEO_AUDIO_MIX,
  DEFAULT_VIDEO_VOICEOVER,
  VIDEO_BGM_CATALOG,
  type VideoBgmPreset,
  type VideoBlueprint,
  type VideoTransitionStyle,
  type VideoTtsVoice,
  computeEffectiveTransitionFrames,
  computeVideoDurationSec,
  computeVideoTotalFrames,
  sanitizeVideoBlueprint,
} from "@studio/shared";
import { KivoShortVideo } from "@studio/video-templates";
import { uploadMediaFile } from "@/lib/client-upload";

interface VideoStudioViewProps {
  projectId: string;
  initialBlueprint: VideoBlueprint | null;
  outputVideoUrl: string | null;
  outputVideoSizeBytes?: number | null;
  isBusy: boolean;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string | null) => void;
}

type InspectorTab = "clips" | "subtitles" | "audio" | "caption";

function formatTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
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
  const [activeTab, setActiveTab] = useState<InspectorTab>("clips");
  const [selectedClipIdx, setSelectedClipIdx] = useState<number>(0);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [currentFrame, setCurrentFrame] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [timelineZoom, setTimelineZoom] = useState<1 | 1.5 | 2>(1);

  const playerRef = useRef<PlayerRef | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const trackAreaRef = useRef<HTMLDivElement | null>(null);

  // Sync Remotion Player playhead & play state into Kivo Timeline
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;

    const handleFrameUpdate = (e: { detail: { frame: number } }) => {
      setCurrentFrame(e.detail.frame);
    };
    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);
    const handleEnded = () => setIsPlaying(false);

    player.addEventListener("frameupdate", handleFrameUpdate);
    player.addEventListener("play", handlePlay);
    player.addEventListener("pause", handlePause);
    player.addEventListener("ended", handleEnded);

    return () => {
      player.removeEventListener("frameupdate", handleFrameUpdate);
      player.removeEventListener("play", handlePlay);
      player.removeEventListener("pause", handlePause);
      player.removeEventListener("ended", handleEnded);
    };
  }, [blueprint !== null]);

  const safeBp = useMemo(
    () => (blueprint ? sanitizeVideoBlueprint(blueprint) : null),
    [blueprint]
  );

  const totalFrames = safeBp ? computeVideoTotalFrames(safeBp) : 300;
  const totalSec = safeBp ? computeVideoDurationSec(safeBp) : 10;
  const fps = safeBp?.fps || 30;
  const currentSec = Math.min(totalSec, currentFrame / fps);

  // Compute exact timeline positions for clips (respecting Remotion transition overlaps)
  const clipTimelineBlocks = useMemo(() => {
    if (!safeBp) return [];
    const blocks: Array<{
      index: number;
      startSec: number;
      endSec: number;
      durationSec: number;
      transitionOverlapSec: number;
    }> = [];
    const transitionFrames = computeEffectiveTransitionFrames(safeBp);
    let cursorFrames = 0;
    for (let i = 0; i < safeBp.clips.length; i++) {
      const clip = safeBp.clips[i];
      const durFrames = Math.max(
        15,
        Math.round((clip.trimEndSec - clip.trimStartSec) * safeBp.fps)
      );
      const startSec = cursorFrames / safeBp.fps;
      const endSec = (cursorFrames + durFrames) / safeBp.fps;
      const overlapFrames =
        i < safeBp.clips.length - 1 ? transitionFrames : 0;
      blocks.push({
        index: i,
        startSec,
        endSec,
        durationSec: durFrames / safeBp.fps,
        transitionOverlapSec: overlapFrames / safeBp.fps,
      });
      cursorFrames += durFrames - overlapFrames;
    }
    return blocks;
  }, [safeBp]);

  if (!safeBp) {
    return (
      <div className="mt-6 rounded-2xl border border-dashed border-[#D8E0D5] bg-white p-10 text-center">
        <Film className="mx-auto mb-2.5 h-8 w-8 text-[#1D7A4F]" />
        <p className="text-sm font-bold text-[#14261D]">
          Menunggu AI Video Director menyusun timeline...
        </p>
        <p className="mt-1 text-xs text-[#6B7F74]">
          Remotion Timeline Studio &amp; editor subtitle akan muncul otomatis
          begitu analisis FFmpeg &amp; Gemini selesai.
        </p>
      </div>
    );
  }

  const activeBp = safeBp;
  const voiceover = activeBp.voiceover ?? DEFAULT_VIDEO_VOICEOVER;
  const audioMix = activeBp.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX;
  const transitionStyle: VideoTransitionStyle =
    activeBp.transitionStyle ?? "auto_mix";
  const clampedSelectedClipIdx = Math.min(
    selectedClipIdx,
    Math.max(0, activeBp.clips.length - 1)
  );
  const selectedClip = activeBp.clips[clampedSelectedClipIdx];

  function seekToSec(sec: number) {
    const clampedSec = Math.max(0, Math.min(totalSec, sec));
    const frame = Math.max(
      0,
      Math.min(totalFrames - 1, Math.round(clampedSec * fps))
    );
    playerRef.current?.seekTo(frame);
    setCurrentFrame(frame);
  }

  function togglePlay() {
    if (!playerRef.current) return;
    if (playerRef.current.isPlaying()) {
      playerRef.current.pause();
    } else {
      playerRef.current.play();
    }
  }

  function handleRulerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const scrub = (clientX: number) => {
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      seekToSec(ratio * totalSec);
    };
    scrub(e.clientX);

    const onMove = (ev: PointerEvent) => scrub(ev.clientX);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startClipTrimDrag(
    e: React.PointerEvent<HTMLDivElement>,
    clipIdx: number,
    edge: "left" | "right"
  ) {
    e.stopPropagation();
    const container = trackAreaRef.current;
    if (!container) return;
    const widthPx = container.getBoundingClientRect().width;
    const startX = e.clientX;
    const initialClip = activeBp.clips[clipIdx];
    if (!initialClip) return;
    const origStart = initialClip.trimStartSec;
    const origEnd = initialClip.trimEndSec;
    const maxEnd = origEnd + 15;

    const onMove = (ev: PointerEvent) => {
      const deltaSec = ((ev.clientX - startX) / widthPx) * totalSec;
      setBlueprint((prev) => {
        if (!prev) return prev;
        const clips = prev.clips.map((c, i) => {
          if (i !== clipIdx) return c;
          if (edge === "left") {
            const nextStart = Number(
              Math.max(0, Math.min(origEnd - 0.8, origStart + deltaSec)).toFixed(1)
            );
            return { ...c, trimStartSec: nextStart };
          }
          const nextEnd = Number(
            Math.max(origStart + 0.8, Math.min(maxEnd, origEnd + deltaSec)).toFixed(1)
          );
          return { ...c, trimEndSec: nextEnd };
        });
        return { ...prev, clips };
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startCaptionEdgeDrag(
    e: React.PointerEvent<HTMLDivElement>,
    capIdx: number,
    edge: "left" | "right"
  ) {
    e.stopPropagation();
    const container = trackAreaRef.current;
    if (!container) return;
    const widthPx = container.getBoundingClientRect().width;
    const startX = e.clientX;
    const initialCap = activeBp.captions[capIdx];
    if (!initialCap) return;
    const origStart = initialCap.startSec;
    const origEnd = initialCap.endSec;

    const onMove = (ev: PointerEvent) => {
      const deltaSec = ((ev.clientX - startX) / widthPx) * totalSec;
      setBlueprint((prev) => {
        if (!prev) return prev;
        const captions = prev.captions.map((c, i) => {
          if (i !== capIdx) return c;
          if (edge === "left") {
            const nextStart = Number(
              Math.max(0, Math.min(origEnd - 0.4, origStart + deltaSec)).toFixed(1)
            );
            return { ...c, startSec: nextStart };
          }
          const nextEnd = Number(
            Math.max(origStart + 0.4, Math.min(totalSec, origEnd + deltaSec)).toFixed(1)
          );
          return { ...c, endSec: nextEnd };
        });
        return { ...prev, captions };
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function moveClip(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= activeBp.clips.length) return;
    setBlueprint((prev) => {
      if (!prev) return prev;
      const next = [...prev.clips];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, clips: next };
    });
    setSelectedClipIdx(target);
  }

  function addCaptionAtPlayhead() {
    const startSec = Number(Math.min(Math.max(0, totalSec - 1.5), currentSec).toFixed(1));
    const endSec = Number(Math.min(totalSec, startSec + 2.0).toFixed(1));
    const newId = `cap-${Date.now()}`;
    setBlueprint((prev) =>
      prev
        ? {
            ...prev,
            captions: [
              ...prev.captions,
              {
                id: newId,
                startSec,
                endSec,
                text: "Teks subtitle baru",
                highlightWord: "",
              },
            ],
          }
        : prev
    );
    setSelectedCaptionId(newId);
    setActiveTab("subtitles");
  }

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
      const uploaded = await uploadMediaFile(file, "bgm_audio");
      stopBgmPreview();
      setBlueprint((prev) =>
        prev
          ? {
              ...prev,
              audioMix: {
                ...(prev.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX),
                bgmPreset: "custom",
                bgmCustomUrl: uploaded.publicUrl,
                bgmCustomR2Key: uploaded.r2Key,
              },
            }
          : prev
      );
      onNotice(
        `Musik BGM "${file.name}" siap diputar di Remotion Studio! Klik Simpan atau Export MP4 ($0) untuk menyimpannya.`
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
      onNotice("Perubahan timeline, subtitle, & audio berhasil disimpan!");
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
        "Remotion sedang merender ulang MP4 1080×1920 sesuai editan timeline kamu ($0 biaya AI)..."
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

  const playheadPercent = totalSec > 0 ? Math.min(100, (currentSec / totalSec) * 100) : 0;
  const tickStepSec = totalSec > 35 ? 5 : totalSec > 18 ? 2 : 1;
  const rulerTicks: number[] = [];
  for (let t = 0; t <= Math.ceil(totalSec); t += tickStepSec) {
    if (t <= totalSec + 0.05) rulerTicks.push(t);
  }
  const activeBgmInfo = VIDEO_BGM_CATALOG.find((p) => p.id === audioMix.bgmPreset);

  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-[#DCE4DA] bg-white shadow-[0_2px_12px_rgba(16,42,30,0.06)]">
      {/* TOP STUDIO TOOLBAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#101D17] px-5 py-3 text-white">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#B9F36B] px-3 py-1 text-[11px] font-extrabold text-[#133827]">
            <Sparkles className="h-3 w-3" />
            <span>Kivo Remotion Studio</span>
          </div>
          <span className="rounded-lg bg-white/10 px-2.5 py-1 font-mono text-[11px] text-white/80">
            {safeBp.width}×{safeBp.height} • {safeBp.fps}fps • {totalSec.toFixed(1)}s
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null || isBusy}
            onClick={handleSaveOnly}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/15 disabled:opacity-50"
          >
            {busyAction === "save" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#B9F36B]" />
            ) : (
              <Save className="h-3.5 w-3.5 text-[#B9F36B]" />
            )}
            <span>Simpan Draft</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null || isBusy}
            onClick={handleRerenderVideo}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9F36B] px-3.5 py-1.5 text-xs font-extrabold text-[#133827] transition hover:bg-[#a9e855] disabled:opacity-50"
          >
            {busyAction === "rerender" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Export MP4 Final ($0)</span>
          </button>

          {outputVideoUrl && (
            <a
              href={
                outputVideoUrl.startsWith("/api/media/")
                  ? `${outputVideoUrl}?download=1`
                  : outputVideoUrl
              }
              download
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#16633F]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download MP4{sizeMb ? ` (${sizeMb})` : ""}</span>
            </a>
          )}
        </div>
      </div>

      {/* UPPER WORKSPACE: LIVE REMOTION STAGE (LEFT) + TABBED INSPECTOR (RIGHT) */}
      <div className="grid lg:grid-cols-12">
        {/* LEFT: LIVE 9:16 REMOTION PLAYER + TRANSPORT BAR */}
        <div className="flex flex-col items-center justify-between border-b border-[#E5E9E2] bg-[#0B1612] p-5 lg:col-span-5 lg:border-b-0 lg:border-r lg:border-white/10">
          <div className="w-full max-w-[270px] overflow-hidden rounded-2xl border border-white/15 bg-black shadow-2xl">
            <Player
              ref={playerRef}
              component={KivoShortVideo}
              inputProps={{ blueprint: safeBp }}
              durationInFrames={totalFrames}
              fps={safeBp.fps}
              compositionWidth={safeBp.width}
              compositionHeight={safeBp.height}
              loop
              style={{ width: "100%", aspectRatio: "9 / 16" }}
            />
          </div>

          {/* Custom Studio Transport Controls */}
          <div className="mt-4 flex w-full max-w-[360px] items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => seekToSec(0)}
                title="Ke awal (0.0s)"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                title={isPlaying ? "Pause" : "Play"}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#B9F36B] text-[#133827] transition hover:bg-[#a9e855]"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={() => seekToSec(totalSec)}
                title="Ke akhir"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            <div className="text-right font-mono text-[11px]">
              <div className="font-bold text-[#B9F36B]">
                {formatTimecode(currentSec)}{" "}
                <span className="text-white/50">/ {formatTimecode(totalSec)}</span>
              </div>
              <div className="text-[10px] text-white/50">
                Frame {currentFrame} / {totalFrames}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT: TABBED STUDIO INSPECTOR */}
        <div className="flex flex-col bg-white lg:col-span-7">
          {/* Inspector Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E5E9E2] bg-[#FAFBF9] px-4 pt-2.5">
            {(
              [
                { id: "clips", label: `Klip (${safeBp.clips.length})`, icon: Scissors },
                { id: "subtitles", label: `Subtitle & Hook (${safeBp.captions.length})`, icon: Type },
                { id: "audio", label: "Audio, TTS & SFX", icon: Sliders },
                { id: "caption", label: "Caption Sosmed", icon: FileText },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-t-xl border-b-2 px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? "border-[#1D7A4F] bg-white text-[#133827]"
                      : "border-transparent text-[#5B6F64] hover:text-[#14261D]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Inspector Content Area */}
          <div className="flex-1 overflow-y-auto p-5" style={{ maxHeight: 500 }}>
            {activeTab === "clips" && selectedClip && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#14261D]">
                      Inspektor Klip #{clampedSelectedClipIdx + 1} —{" "}
                      <span className="capitalize text-[#1D7A4F]">
                        {selectedClip.clipRole.replace("_", " ")}
                      </span>
                    </h3>
                    <p className="text-[11px] text-[#6B7F74]">
                      Klik blok klip di timeline bawah untuk berganti klip, atau
                      geser tepi blok untuk memotong durasi secara visual.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={clampedSelectedClipIdx === 0}
                      onClick={() => moveClip(clampedSelectedClipIdx, -1)}
                      title="Geser urutan ke kiri"
                      className="rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#14261D] hover:bg-[#EDF4EC] disabled:opacity-40"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={clampedSelectedClipIdx === safeBp.clips.length - 1}
                      onClick={() => moveClip(clampedSelectedClipIdx, 1)}
                      title="Geser urutan ke kanan"
                      className="rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#14261D] hover:bg-[#EDF4EC] disabled:opacity-40"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Clip Trim & Effects Controls */}
                <div className="grid gap-3 rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] p-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Mulai Potong (detik)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={Math.max(0, selectedClip.trimEndSec - 0.8)}
                      value={selectedClip.trimStartSec}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                clips: prev.clips.map((c, i) =>
                                  i === clampedSelectedClipIdx
                                    ? {
                                        ...c,
                                        trimStartSec: Math.max(
                                          0,
                                          Math.min(c.trimEndSec - 0.8, val)
                                        ),
                                      }
                                    : c
                                ),
                              }
                            : prev
                        );
                      }}
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 font-mono text-xs text-[#14261D] outline-none focus:border-[#1D7A4F]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Akhir Potong (detik) • Durasi{" "}
                      {(selectedClip.trimEndSec - selectedClip.trimStartSec).toFixed(1)}s
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={selectedClip.trimStartSec + 0.8}
                      value={selectedClip.trimEndSec}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                clips: prev.clips.map((c, i) =>
                                  i === clampedSelectedClipIdx
                                    ? {
                                        ...c,
                                        trimEndSec: Math.max(
                                          c.trimStartSec + 0.8,
                                          val
                                        ),
                                      }
                                    : c
                                ),
                              }
                            : prev
                        );
                      }}
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 font-mono text-xs text-[#14261D] outline-none focus:border-[#1D7A4F]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Badge Layar Klip (Opsional)
                    </label>
                    <input
                      value={selectedClip.overlayBadge || ""}
                      placeholder="mis. STEP 1, BEFORE, HASIL"
                      onChange={(e) =>
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                clips: prev.clips.map((c, i) =>
                                  i === clampedSelectedClipIdx
                                    ? { ...c, overlayBadge: e.target.value }
                                    : c
                                ),
                              }
                            : prev
                        )
                      }
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Efek Kamera (Zoom)
                    </label>
                    <select
                      value={selectedClip.zoomEffect}
                      onChange={(e) =>
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                clips: prev.clips.map((c, i) =>
                                  i === clampedSelectedClipIdx
                                    ? {
                                        ...c,
                                        zoomEffect: e.target.value as
                                          | "none"
                                          | "slow_zoom_in"
                                          | "slow_zoom_out",
                                      }
                                    : c
                                ),
                              }
                            : prev
                        )
                      }
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 text-xs font-medium text-[#14261D] outline-none focus:border-[#1D7A4F]"
                    >
                      <option value="none">Diam (Statis)</option>
                      <option value="slow_zoom_in">Slow Zoom In</option>
                      <option value="slow_zoom_out">Slow Zoom Out</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-[#E5E9E2] bg-white px-3 py-2 sm:col-span-2">
                    <span className="text-xs font-semibold text-[#14261D]">
                      Audio Asli Rekaman Klip #{clampedSelectedClipIdx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                clips: prev.clips.map((c, i) =>
                                  i === clampedSelectedClipIdx
                                    ? { ...c, muted: !c.muted }
                                    : c
                                ),
                              }
                            : prev
                        )
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        selectedClip.muted
                          ? "border border-[#DCE2D9] bg-[#F9FAF8] text-[#6B7F74]"
                          : "bg-[#EDF4EC] text-[#1D7A4F]"
                      }`}
                    >
                      {selectedClip.muted ? (
                        <>
                          <VolumeX className="h-3.5 w-3.5" /> Dibisukan
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" /> Aktif
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Global Transition Selector */}
                <div className="rounded-xl border border-[#E5E9E2] bg-white p-4">
                  <label className="mb-1.5 block text-xs font-bold text-[#14261D]">
                    Gaya Transisi Antar Klip (Remotion Transitions)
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
                    <option value="auto_mix">
                      Dinamis Otomatis (Slide + Fade + Wipe)
                    </option>
                    <option value="slide">Slide Geser Halus</option>
                    <option value="fade">Crossfade Sinematik</option>
                    <option value="wipe">Wipe Sapu Cepat</option>
                    <option value="flip">Flip 3D Dinamis</option>
                    <option value="none">Hard Cut (Tanpa Transisi)</option>
                  </select>
                </div>
              </div>
            )}

            {activeTab === "subtitles" && (
              <div className="space-y-4">
                {/* Subtitle Visual Style */}
                <div className="grid gap-2.5 sm:grid-cols-3">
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
                        className={`rounded-xl border p-2.5 text-left transition ${
                          active
                            ? "border-[#1D7A4F] bg-[#EDF4EC]/70"
                            : "border-[#E5E9E2] bg-[#FAFBF9] hover:border-[#C7D2C5]"
                        }`}
                      >
                        <div className="text-xs font-bold text-[#14261D]">
                          {label}
                        </div>
                        <div className="mt-0.5 text-[10px] text-[#6B7F74]">
                          {desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Hook & CTA */}
                <div className="grid gap-2.5 rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] p-3.5 sm:grid-cols-2">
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
                      className="w-full rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-xs text-[#14261D]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Headline Hook Pembuka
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
                      className="w-full rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-xs font-bold text-[#14261D]"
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
                      className="w-full rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-xs text-[#14261D]"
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
                      className="w-full rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#14261D]"
                    />
                  </div>
                </div>

                {/* Timed Captions List */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-xs font-bold text-[#14261D]">
                      Daftar Baris Subtitle (Klik untuk loncat playhead)
                    </h4>
                    <button
                      type="button"
                      onClick={addCaptionAtPlayhead}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#D4E4D3] bg-[#EDF4EC] px-2.5 py-1 text-[11px] font-bold text-[#1D7A4F] hover:bg-[#E1EFE0]"
                    >
                      <Plus className="h-3 w-3" /> Tambah di {currentSec.toFixed(1)}s
                    </button>
                  </div>

                  <div className="space-y-2">
                    {safeBp.captions.map((cap, idx) => {
                      const isSel = selectedCaptionId === cap.id;
                      return (
                        <div
                          key={cap.id}
                          onClick={() => {
                            setSelectedCaptionId(cap.id);
                            seekToSec(cap.startSec);
                          }}
                          className={`grid cursor-pointer items-center gap-2 rounded-xl border p-2 transition sm:grid-cols-12 ${
                            isSel
                              ? "border-[#1D7A4F] bg-[#EDF4EC]/50"
                              : "border-[#ECEFE9] bg-[#F9FAF8] hover:border-[#C7D2C5]"
                          }`}
                        >
                          <div className="flex items-center gap-1 font-mono text-[11px] text-[#5B6F64] sm:col-span-3">
                            <input
                              type="number"
                              step="0.2"
                              min={0}
                              value={cap.startSec}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                setBlueprint((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        captions: prev.captions.map((c, i) =>
                                          i === idx
                                            ? { ...c, startSec: Number(e.target.value) }
                                            : c
                                        ),
                                      }
                                    : prev
                                )
                              }
                              className="w-14 rounded-lg border border-[#DCE2D9] bg-white px-1 py-1 text-center text-[11px]"
                            />
                            <span>–</span>
                            <input
                              type="number"
                              step="0.2"
                              min={0.4}
                              value={cap.endSec}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                setBlueprint((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        captions: prev.captions.map((c, i) =>
                                          i === idx
                                            ? { ...c, endSec: Number(e.target.value) }
                                            : c
                                        ),
                                      }
                                    : prev
                                )
                              }
                              className="w-14 rounded-lg border border-[#DCE2D9] bg-white px-1 py-1 text-center text-[11px]"
                            />
                          </div>
                          <input
                            value={cap.text}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setBlueprint((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      captions: prev.captions.map((c, i) =>
                                        i === idx ? { ...c, text: e.target.value } : c
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#14261D] sm:col-span-6"
                          />
                          <input
                            value={cap.highlightWord || ""}
                            placeholder="Sorot"
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setBlueprint((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      captions: prev.captions.map((c, i) =>
                                        i === idx
                                          ? { ...c, highlightWord: e.target.value }
                                          : c
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="rounded-lg border border-[#DCE2D9] bg-white px-2 py-1.5 text-[11px] text-[#1D7A4F] sm:col-span-2"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setBlueprint((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      captions: prev.captions.filter((_, i) => i !== idx),
                                    }
                                  : prev
                              );
                            }}
                            className="flex justify-center rounded-lg p-1.5 text-[#85968C] hover:bg-red-50 hover:text-red-600 sm:col-span-1"
                            title="Hapus baris"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "audio" && (
              <div className="space-y-4">
                {/* Voiceover TTS */}
                <div className="rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-[#14261D]">
                        Suara Narator AI (Edge Neural TTS • Gratis)
                      </h4>
                      <p className="text-[11px] text-[#6B7F74]">
                        Otomatis membacakan subtitle &amp; sinkron ke layar saat Export MP4.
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
                      className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                        voiceover.enabled
                          ? "bg-[#1D7A4F] text-white"
                          : "border border-[#DCE2D9] bg-white text-[#5B6F64]"
                      }`}
                    >
                      {voiceover.enabled ? "Voiceover: AKTIF" : "Voiceover: MATI"}
                    </button>
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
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
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 text-xs font-medium text-[#14261D] disabled:opacity-50"
                    >
                      <option value="id_female">Gadis — Wanita ID Natural</option>
                      <option value="id_male">Ardi — Pria ID Santai</option>
                      <option value="en_female">Ava — English Female</option>
                      <option value="en_male">Andrew — English Male</option>
                    </select>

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
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 text-xs font-medium text-[#14261D] disabled:opacity-50"
                    >
                      <option value="0.95">0.95× (Santai)</option>
                      <option value="1">1.00× (Normal)</option>
                      <option value="1.08">1.08× (Reels / TikTok)</option>
                      <option value="1.15">1.15× (Cepat &amp; Dinamis)</option>
                    </select>
                  </div>
                </div>

                {/* BGM & SFX */}
                <div className="rounded-xl border border-[#E5E9E2] bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-[#14261D]">
                      Musik Latar (BGM) &amp; Sound Effects (Auto-Ducking)
                    </h4>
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
                      className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                        audioMix.sfxEnabled
                          ? "bg-[#133827] text-[#B9F36B]"
                          : "border border-[#DCE2D9] bg-[#F9FAF8] text-[#5B6F64]"
                      }`}
                    >
                      {audioMix.sfxEnabled ? "SFX: AKTIF" : "SFX: MATI"}
                    </button>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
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
                      className="flex-1 rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-medium text-[#14261D]"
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
                        title={bgmPreviewPlaying ? "Stop" : "Dengar preview BGM"}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#1D7A4F] hover:bg-[#EDF4EC]"
                      >
                        {bgmPreviewPlaying ? (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current" />
                        )}
                      </button>
                    )}

                    <label
                      title="Upload musik MP3/WAV sendiri"
                      className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#5B6F64] hover:border-[#1D7A4F] hover:text-[#1D7A4F]"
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

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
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
                        <span>Volume SFX (Whoosh/Pop/Chime)</span>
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
              </div>
            )}

            {activeTab === "caption" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-[#14261D]">
                    Caption Reels &amp; TikTok Siap Posting
                  </h4>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        "caption",
                        [safeBp.caption, "", safeBp.hashtags.join(" ")]
                          .join("\n")
                          .trim()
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
                        <Copy className="h-3.5 w-3.5" /> Copy Caption
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={safeBp.caption}
                  onChange={(e) =>
                    setBlueprint((prev) =>
                      prev ? { ...prev, caption: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] p-3 text-xs leading-relaxed text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
                <div className="flex flex-wrap gap-1.5">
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
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM DOCK: INTERACTIVE MULTI-TRACK VISUAL TIMELINE */}
      <div className="border-t border-white/10 bg-[#101D17] text-white">
        {/* Timeline Header Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2 text-[11px]">
          <div className="flex items-center gap-3">
            <span className="font-bold text-[#B9F36B]">Multi-Track Timeline</span>
            <span className="hidden text-white/55 sm:inline">
              Klik penggaris untuk scrub • Klik blok untuk edit • Geser tepi kiri/kanan blok untuk trim
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={addCaptionAtPlayhead}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-white/90 hover:bg-white/15"
            >
              <Plus className="h-3 w-3 text-[#B9F36B]" /> Subtitle
            </button>
            <div className="flex items-center rounded-lg border border-white/15 bg-black/30 p-0.5">
              {([1, 1.5, 2] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setTimelineZoom(z)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                    timelineZoom === z
                      ? "bg-[#B9F36B] text-[#133827]"
                      : "text-white/65 hover:text-white"
                  }`}
                >
                  {z === 1 ? "Fit" : `${z}×`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Scrollable Tracks Area */}
        <div className="overflow-x-auto">
          <div
            className="flex min-w-[680px]"
            style={{ width: `${timelineZoom * 100}%` }}
          >
            {/* Track Labels Column */}
            <div className="w-28 shrink-0 border-r border-white/10 bg-[#0D1813] text-[10px] font-bold uppercase tracking-wider text-white/60">
              <div className="flex h-7 items-center border-b border-white/10 px-3 text-[#B9F36B]">
                Waktu
              </div>
              <div className="flex h-9 items-center gap-1.5 border-b border-white/10 px-3">
                <Sparkles className="h-3 w-3 text-amber-400" /> Hook/CTA
              </div>
              <div className="flex h-12 items-center gap-1.5 border-b border-white/10 px-3">
                <Film className="h-3 w-3 text-emerald-400" /> Klip Video
              </div>
              <div className="flex h-10 items-center gap-1.5 border-b border-white/10 px-3">
                <Type className="h-3 w-3 text-sky-400" /> Subtitle
              </div>
              <div className="flex h-9 items-center gap-1.5 border-b border-white/10 px-3">
                <Mic className="h-3 w-3 text-violet-400" /> Voiceover
              </div>
              <div className="flex h-9 items-center gap-1.5 px-3">
                <Music className="h-3 w-3 text-lime-400" /> BGM &amp; SFX
              </div>
            </div>

            {/* Interactive Tracks + Playhead Overlay */}
            <div ref={trackAreaRef} className="relative flex-1 select-none">
              {/* Time Ruler */}
              <div
                onPointerDown={handleRulerPointerDown}
                className="relative h-7 cursor-ew-resize border-b border-white/10 bg-[#0D1813]"
              >
                {rulerTicks.map((t) => {
                  const leftPct = totalSec > 0 ? (t / totalSec) * 100 : 0;
                  return (
                    <div
                      key={t}
                      style={{ left: `${leftPct}%` }}
                      className="absolute top-0 flex h-full flex-col justify-end border-l border-white/15 pl-1 pb-1 font-mono text-[9px] text-white/50"
                    >
                      {t}s
                    </div>
                  );
                })}
              </div>

              {/* TRACK 1: HOOK & CTA */}
              <div className="relative h-9 border-b border-white/10 bg-[#12221B]">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("subtitles");
                    seekToSec(0);
                  }}
                  style={{
                    left: "0%",
                    width: `${Math.min(100, (safeBp.hookOverlay.durationSec / totalSec) * 100)}%`,
                  }}
                  className="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-md border border-amber-400/50 bg-amber-500/20 px-2 text-left text-[10px] font-bold text-amber-200 transition hover:bg-amber-500/35"
                >
                  <span className="truncate">
                    HOOK: {safeBp.hookOverlay.headline}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("subtitles");
                    seekToSec(Math.max(0, totalSec - safeBp.ctaOverlay.durationSec));
                  }}
                  style={{
                    left: `${Math.max(0, ((totalSec - safeBp.ctaOverlay.durationSec) / totalSec) * 100)}%`,
                    width: `${Math.min(100, (safeBp.ctaOverlay.durationSec / totalSec) * 100)}%`,
                  }}
                  className="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-md border border-amber-300/40 bg-amber-400/15 px-2 text-left text-[10px] font-semibold text-amber-100 transition hover:bg-amber-400/30"
                >
                  <span className="truncate">
                    CTA: {safeBp.ctaOverlay.buttonLabel}
                  </span>
                </button>
              </div>

              {/* TRACK 2: VIDEO CLIPS & TRANSITIONS */}
              <div className="relative h-12 border-b border-white/10 bg-[#0F1D17]">
                {clipTimelineBlocks.map((blk) => {
                  const clip = safeBp.clips[blk.index];
                  const leftPct = (blk.startSec / totalSec) * 100;
                  const widthPct = Math.max(
                    3,
                    ((blk.endSec - blk.startSec) / totalSec) * 100
                  );
                  const isSel = blk.index === clampedSelectedClipIdx;
                  return (
                    <div
                      key={clip.id}
                      onClick={() => {
                        setSelectedClipIdx(blk.index);
                        setActiveTab("clips");
                        seekToSec(blk.startSec);
                      }}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className={`group absolute top-1.5 bottom-1.5 flex cursor-pointer items-center justify-between overflow-hidden rounded-lg border px-2.5 text-[10px] transition ${
                        isSel
                          ? "z-10 border-[#B9F36B] bg-[#1D7A4F]/60 text-white shadow-[0_0_0_1px_#B9F36B]"
                          : "border-emerald-400/35 bg-emerald-800/40 text-emerald-100 hover:bg-emerald-700/50"
                      }`}
                    >
                      {/* Left trim handle */}
                      <div
                        onPointerDown={(e) =>
                          startClipTrimDrag(e, blk.index, "left")
                        }
                        title="Geser untuk trim awal klip"
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/15 opacity-0 transition group-hover:opacity-100 hover:bg-[#B9F36B]"
                      />
                      <div className="min-w-0 truncate">
                        <span className="font-extrabold text-[#B9F36B]">
                          #{blk.index + 1}
                        </span>{" "}
                        <span className="capitalize">
                          {clip.clipRole.replace("_", " ")}
                        </span>
                        <span className="ml-1 text-white/60">
                          ({blk.durationSec.toFixed(1)}s)
                        </span>
                      </div>
                      {clip.muted && (
                        <VolumeX className="ml-1 h-3 w-3 shrink-0 text-white/50" />
                      )}
                      {/* Right trim handle */}
                      <div
                        onPointerDown={(e) =>
                          startClipTrimDrag(e, blk.index, "right")
                        }
                        title="Geser untuk trim akhir klip"
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/15 opacity-0 transition group-hover:opacity-100 hover:bg-[#B9F36B]"
                      />
                    </div>
                  );
                })}
              </div>

              {/* TRACK 3: SUBTITLES */}
              <div className="relative h-10 border-b border-white/10 bg-[#12221B]">
                {safeBp.captions.map((cap, idx) => {
                  const leftPct = Math.max(0, (cap.startSec / totalSec) * 100);
                  const widthPct = Math.max(
                    2,
                    ((cap.endSec - cap.startSec) / totalSec) * 100
                  );
                  const isSel = selectedCaptionId === cap.id;
                  return (
                    <div
                      key={cap.id}
                      onClick={() => {
                        setSelectedCaptionId(cap.id);
                        setActiveTab("subtitles");
                        seekToSec(cap.startSec);
                      }}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className={`group absolute top-1.5 bottom-1.5 flex cursor-pointer items-center overflow-hidden rounded-md border px-2 text-[10px] transition ${
                        isSel
                          ? "z-10 border-sky-300 bg-sky-500/45 text-white"
                          : "border-sky-400/35 bg-sky-600/25 text-sky-100 hover:bg-sky-500/35"
                      }`}
                    >
                      <div
                        onPointerDown={(e) =>
                          startCaptionEdgeDrag(e, idx, "left")
                        }
                        title="Geser waktu mulai subtitle"
                        className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-sky-200/40 opacity-0 group-hover:opacity-100"
                      />
                      <span className="truncate font-medium">{cap.text}</span>
                      <div
                        onPointerDown={(e) =>
                          startCaptionEdgeDrag(e, idx, "right")
                        }
                        title="Geser waktu akhir subtitle"
                        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-sky-200/40 opacity-0 group-hover:opacity-100"
                      />
                    </div>
                  );
                })}
              </div>

              {/* TRACK 4: VOICEOVER TTS */}
              <div
                onClick={() => setActiveTab("audio")}
                className="relative flex h-9 cursor-pointer items-center border-b border-white/10 bg-[#0F1D17] px-2"
              >
                {voiceover.enabled ? (
                  <div className="flex h-6 w-full items-center justify-between overflow-hidden rounded-md border border-violet-400/40 bg-violet-600/25 px-2.5 text-[10px] text-violet-100 hover:bg-violet-600/35">
                    <span className="truncate font-semibold">
                      Edge Neural TTS • {voiceover.voice} ({voiceover.speed}×)
                    </span>
                    <span className="shrink-0 text-[9px] text-violet-200/75">
                      {voiceover.audioUrl ? "Audio Tersinkron" : "Siap Export"}
                    </span>
                  </div>
                ) : (
                  <span className="text-[10px] text-white/40">
                    Voiceover AI nonaktif — klik untuk aktifkan
                  </span>
                )}
              </div>

              {/* TRACK 5: BGM & SFX MARKERS */}
              <div
                onClick={() => setActiveTab("audio")}
                className="relative flex h-9 cursor-pointer items-center bg-[#12221B] px-2"
              >
                {audioMix.bgmPreset !== "none" ? (
                  <div className="flex h-6 w-full items-center justify-between overflow-hidden rounded-md border border-lime-400/35 bg-lime-500/15 px-2.5 text-[10px] text-lime-100 hover:bg-lime-500/25">
                    <span className="truncate font-semibold">
                      BGM:{" "}
                      {audioMix.bgmPreset === "custom"
                        ? "Musik Kustom"
                        : activeBgmInfo?.label || audioMix.bgmPreset}{" "}
                      • Vol {Math.round(audioMix.bgmVolume * 100)}% (Auto-Ducking)
                    </span>
                    {audioMix.sfxEnabled && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded bg-lime-400/20 px-1.5 py-0.5 text-[9px] font-bold text-[#B9F36B]">
                        <Zap className="h-2.5 w-2.5" /> SFX Aktif
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-[10px] text-white/40">
                    Tanpa BGM — klik untuk pilih musik latar atau upload MP3
                  </span>
                )}

                {/* SFX cue markers aligned with clip transitions */}
                {audioMix.sfxEnabled &&
                  clipTimelineBlocks.slice(0, -1).map((blk) => {
                    const leftPct = (blk.endSec / totalSec) * 100;
                    return (
                      <span
                        key={`sfx-${blk.index}`}
                        style={{ left: `${leftPct}%` }}
                        title={`SFX transisi klip #${blk.index + 1} → #${blk.index + 2}`}
                        className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-[#133827] bg-[#B9F36B]"
                      />
                    );
                  })}
              </div>

              {/* LIVE PLAYHEAD LINE ACROSS ALL 5 TRACKS */}
              <div
                style={{ left: `${playheadPercent}%` }}
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-[#B9F36B] shadow-[0_0_8px_rgba(185,243,107,0.9)]"
              >
                <div className="h-2.5 w-2.5 -translate-x-[4px] rounded-b-sm bg-[#B9F36B]" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
