"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Move,
  ImagePlus,
  Video,
  Send,
  CheckCircle2,
  AlertTriangle,
  CopyPlus,
  RotateCcw,
  Wand2,
} from "lucide-react";
import {
  DEFAULT_VIDEO_AUDIO_MIX,
  DEFAULT_VIDEO_LAYOUT_POSITIONS,
  DEFAULT_VIDEO_VOICEOVER,
  VIDEO_BGM_CATALOG,
  type VideoBgmPreset,
  type VideoBlueprint,
  type VideoExportResolution,
  type VideoOverlayAsset,
  type VideoTransitionStyle,
  type VideoTtsVoice,
  computeEffectiveTransitionFrames,
  computeVideoDurationSec,
  computeVideoTotalFrames,
  sanitizeVideoBlueprint,
} from "@studio/shared";
import { KivoShortVideo } from "@studio/video-templates";
import { uploadMediaFile } from "@/lib/client-upload";
import { VideoClipBlock } from "@/components/VideoClipBlock";

interface VideoStudioViewProps {
  projectId: string;
  initialBlueprint: VideoBlueprint | null;
  outputVideoUrl: string | null;
  outputVideoSizeBytes?: number | null;
  isBusy: boolean;
  busyStepText?: string | null;
  busyProgressPct?: number;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string | null) => void;
}

type InspectorTab = "ai" | "clips" | "subtitles" | "assets" | "audio" | "caption";

const QUICK_VIDEO_AI_PROMPTS = [
  "Percepat ritme potongan jadi lebih padat & dinamis ala TikTok",
  "Buat hook pembuka lebih bikin penasaran dan nendang dalam 3 detik pertama",
  "Ubah gaya subtitle jadi Kinetic Pop besar dengan bahasa lebih santai & gaul",
  "Ganti transisi jadi dinamis & musik BGM jadi Energetic TikTok",
  "Perbaiki alur storytelling subtitle dan buat CTA penutup lebih persuasif",
];

function formatTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function probeLocalVideoDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    const done = (dur: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0.5 ? dur : 5);
    };
    video.onloadedmetadata = () => done(video.duration);
    video.onerror = () => done(5);
    video.src = url;
  });
}

export function VideoStudioView({
  projectId,
  initialBlueprint,
  outputVideoUrl,
  outputVideoSizeBytes,
  isBusy,
  busyStepText,
  busyProgressPct = 10,
  onRefresh,
  onNotice,
}: VideoStudioViewProps) {
  const [blueprint, setBlueprint] = useState<VideoBlueprint | null>(
    initialBlueprint ? sanitizeVideoBlueprint(initialBlueprint) : null
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [bgmPreviewPlaying, setBgmPreviewPlaying] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState<
    "clip" | "asset" | "bgm" | null
  >(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>("ai");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [selectedClipIdx, setSelectedClipIdx] = useState<number>(0);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [currentFrame, setCurrentFrame] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [timelineZoom, setTimelineZoom] = useState<1 | 1.5 | 2>(1);
  const [dragReorderClipIdx, setDragReorderClipIdx] = useState<number | null>(null);
  const [canvasDragMode, setCanvasDragMode] = useState<boolean>(true);
  const [activeCanvasDrag, setActiveCanvasDrag] = useState<{
    label: string;
    xPct: number;
    yPct: number;
    snappedCenter: boolean;
  } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [aiPrompt, setAiPrompt] = useState("");
  const [sendingAiPrompt, setSendingAiPrompt] = useState(false);

  const playerRef = useRef<PlayerRef | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const safeBp = useMemo(
    () => (blueprint ? sanitizeVideoBlueprint(blueprint) : null),
    [blueprint]
  );

  const totalFrames = safeBp ? computeVideoTotalFrames(safeBp) : 300;
  const totalSec = safeBp ? computeVideoDurationSec(safeBp) : 10;
  const fps = safeBp?.fps || 30;
  const currentSec = Math.min(totalSec, currentFrame / fps);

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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [(safeBp?.videoRevisions || []).length, isBusy]);

  // Exact clip timeline coordinates matching Remotion <TransitionSeries>
  const clipTimelineBlocks = useMemo(() => {
    if (!safeBp) return [];
    const blocks: Array<{
      index: number;
      id: string;
      startSec: number;
      endSec: number;
      durationSec: number;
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
      const overlapFrames = i < safeBp.clips.length - 1 ? transitionFrames : 0;
      blocks.push({
        index: i,
        id: clip.id,
        startSec,
        endSec,
        durationSec: durFrames / safeBp.fps,
      });
      cursorFrames += durFrames - overlapFrames;
    }
    return blocks;
  }, [safeBp]);

  const seekToSec = useCallback(
    (sec: number) => {
      const clampedSec = Math.max(0, Math.min(totalSec, sec));
      const frame = Math.max(
        0,
        Math.min(totalFrames - 1, Math.round(clampedSec * fps))
      );
      playerRef.current?.seekTo(frame);
      setCurrentFrame(frame);
    },
    [fps, totalFrames, totalSec]
  );

  const togglePlay = useCallback(() => {
    if (!playerRef.current) return;
    if (playerRef.current.isPlaying()) {
      playerRef.current.pause();
    } else {
      playerRef.current.play();
    }
  }, []);

  const handleSplitAtPlayhead = useCallback(() => {
    if (!safeBp) return;
    const targetBlock = clipTimelineBlocks.find(
      (b) => currentSec > b.startSec + 0.6 && currentSec < b.endSec - 0.6
    );
    if (!targetBlock) {
      onNotice(
        "Geser playhead ke tengah sebuah klip video (minimal 0.6 detik dari tepi klip) untuk memotong / Split."
      );
      return;
    }
    const offsetInClip = currentSec - targetBlock.startSec;
    setBlueprint((prev) => {
      if (!prev) return prev;
      const orig = prev.clips[targetBlock.index];
      if (!orig) return prev;
      const splitPoint = Number((orig.trimStartSec + offsetInClip).toFixed(2));
      if (splitPoint <= orig.trimStartSec + 0.5 || splitPoint >= orig.trimEndSec - 0.5) {
        return prev;
      }
      const firstHalf = { ...orig, trimEndSec: splitPoint };
      const secondHalf = {
        ...orig,
        id: `clip-split-${Date.now()}`,
        trimStartSec: splitPoint,
        overlayBadge: "",
      };
      const nextClips = [...prev.clips];
      nextClips.splice(targetBlock.index, 1, firstHalf, secondHalf);
      return { ...prev, clips: nextClips };
    });
    setSelectedClipIdx(targetBlock.index + 1);
    onNotice(`Klip #${targetBlock.index + 1} berhasil dipotong di ${currentSec.toFixed(1)}s!`);
  }, [clipTimelineBlocks, currentSec, onNotice, safeBp]);

  const handleDeleteSelected = useCallback(() => {
    if (!safeBp || selectedKeys.size === 0) return;
    const clipIdsToDelete = new Set<string>();
    const capIdsToDelete = new Set<string>();
    const ovIdsToDelete = new Set<string>();

    selectedKeys.forEach((k) => {
      if (k.startsWith("clip:")) clipIdsToDelete.add(k.slice(5));
      else if (k.startsWith("cap:")) capIdsToDelete.add(k.slice(4));
      else if (k.startsWith("ov:")) ovIdsToDelete.add(k.slice(3));
    });

    setBlueprint((prev) => {
      if (!prev) return prev;
      let nextClips = prev.clips;
      if (clipIdsToDelete.size > 0) {
        const remaining = prev.clips.filter((c) => !clipIdsToDelete.has(c.id));
        if (remaining.length >= 1) {
          nextClips = remaining;
        } else {
          onNotice("Minimal harus tersisa 1 klip video di timeline.");
        }
      }
      const nextCaptions =
        capIdsToDelete.size > 0
          ? prev.captions.filter((c) => !capIdsToDelete.has(c.id))
          : prev.captions;
      const nextAssets =
        ovIdsToDelete.size > 0
          ? (prev.overlayAssets || []).filter((a) => !ovIdsToDelete.has(a.id))
          : prev.overlayAssets;

      return {
        ...prev,
        clips: nextClips,
        captions: nextCaptions,
        ...(nextAssets ? { overlayAssets: nextAssets } : {}),
      };
    });

    setSelectedKeys(new Set());
    setSelectedCaptionId(null);
    setSelectedAssetId(null);
  }, [onNotice, safeBp, selectedKeys]);

  // Keyboard shortcuts like CapCut / Premiere (Space = Play/Pause, S = Split, Delete = Delete Selected)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedKeys.size > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleDeleteSelected, handleSplitAtPlayhead, selectedKeys.size, togglePlay]);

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
  const exportResolution: VideoExportResolution =
    activeBp.exportResolution ?? "1080p";
  const transitionStyle: VideoTransitionStyle =
    activeBp.transitionStyle ?? "auto_mix";
  const overlayAssets = activeBp.overlayAssets || [];
  const videoRevisions = activeBp.videoRevisions || [];

  const hookPos =
    activeBp.layoutPositions?.hook ?? DEFAULT_VIDEO_LAYOUT_POSITIONS.hook;
  const subtitlePos =
    activeBp.layoutPositions?.subtitle ?? DEFAULT_VIDEO_LAYOUT_POSITIONS.subtitle;
  const ctaPos =
    activeBp.layoutPositions?.cta ?? DEFAULT_VIDEO_LAYOUT_POSITIONS.cta;

  const clampedSelectedClipIdx = Math.min(
    selectedClipIdx,
    Math.max(0, activeBp.clips.length - 1)
  );
  const selectedClip = activeBp.clips[clampedSelectedClipIdx];
  const selectedAsset =
    overlayAssets.find((a) => a.id === selectedAssetId) ?? overlayAssets[0] ?? null;

  const hookVisibleNow = currentSec <= activeBp.hookOverlay.durationSec;
  const ctaStartSec = Math.max(0, totalSec - activeBp.ctaOverlay.durationSec);
  const ctaVisibleNow = currentSec >= ctaStartSec;
  const activeCaptionNow = activeBp.captions.find(
    (c) => currentSec >= c.startSec && currentSec <= c.endSec
  );
  const visibleAssetsNow = overlayAssets.filter(
    (a) => currentSec >= a.startSec && currentSec <= a.endSec
  );

  function selectTimelineKey(key: string, shiftKey: boolean) {
    setSelectedKeys((prev) => {
      if (shiftKey) {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }
      return new Set([key]);
    });
  }

  function handleDuplicateSelected() {
    if (selectedKeys.size === 0) return;
    const firstKey = Array.from(selectedKeys)[0];
    if (firstKey.startsWith("clip:")) {
      const id = firstKey.slice(5);
      const idx = activeBp.clips.findIndex((c) => c.id === id);
      if (idx === -1) return;
      const copy = { ...activeBp.clips[idx], id: `clip-dup-${Date.now()}` };
      setBlueprint((prev) => {
        if (!prev) return prev;
        const next = [...prev.clips];
        next.splice(idx + 1, 0, copy);
        return { ...prev, clips: next };
      });
      setSelectedClipIdx(idx + 1);
      setSelectedKeys(new Set([`clip:${copy.id}`]));
    } else if (firstKey.startsWith("cap:")) {
      const id = firstKey.slice(4);
      const cap = activeBp.captions.find((c) => c.id === id);
      if (!cap) return;
      const dur = Math.max(0.6, cap.endSec - cap.startSec);
      const nextStart = Math.min(totalSec - 0.5, cap.endSec + 0.1);
      const copy = {
        ...cap,
        id: `cap-dup-${Date.now()}`,
        startSec: Number(nextStart.toFixed(1)),
        endSec: Number(Math.min(totalSec, nextStart + dur).toFixed(1)),
      };
      setBlueprint((prev) =>
        prev ? { ...prev, captions: [...prev.captions, copy] } : prev
      );
      setSelectedCaptionId(copy.id);
      setSelectedKeys(new Set([`cap:${copy.id}`]));
    } else if (firstKey.startsWith("ov:")) {
      const id = firstKey.slice(3);
      const ov = overlayAssets.find((a) => a.id === id);
      if (!ov) return;
      const copy: VideoOverlayAsset = {
        ...ov,
        id: `ov-dup-${Date.now()}`,
        xPct: Math.min(90, ov.xPct + 5),
        yPct: Math.min(90, ov.yPct + 5),
      };
      setBlueprint((prev) =>
        prev
          ? { ...prev, overlayAssets: [...(prev.overlayAssets || []), copy] }
          : prev
      );
      setSelectedAssetId(copy.id);
      setSelectedKeys(new Set([`ov:${copy.id}`]));
    }
  }

  // Direct Canvas Drag for Hook, Subtitle, CTA, or Overlay Asset!
  function startCanvasElementDrag(
    e: React.PointerEvent<HTMLDivElement>,
    target:
      | { kind: "hook" | "subtitle" | "cta"; label: string }
      | { kind: "asset"; assetId: string; label: string }
  ) {
    e.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();

    const updatePos = (clientX: number, clientY: number) => {
      let xPct = ((clientX - rect.left) / rect.width) * 100;
      let yPct = ((clientY - rect.top) / rect.height) * 100;
      xPct = Math.max(8, Math.min(92, xPct));
      yPct = Math.max(8, Math.min(92, yPct));

      // Magnetic center snap at X = 50%
      const snappedCenter = Math.abs(xPct - 50) <= 2.4;
      if (snappedCenter) xPct = 50;

      const rx = Number(xPct.toFixed(1));
      const ry = Number(yPct.toFixed(1));

      setActiveCanvasDrag({
        label: target.label,
        xPct: rx,
        yPct: ry,
        snappedCenter,
      });

      setBlueprint((prev) => {
        if (!prev) return prev;
        if (target.kind === "asset") {
          return {
            ...prev,
            overlayAssets: (prev.overlayAssets || []).map((a) =>
              a.id === target.assetId ? { ...a, xPct: rx, yPct: ry } : a
            ),
          };
        }
        return {
          ...prev,
          layoutPositions: {
            ...(prev.layoutPositions || {}),
            [target.kind]: { xPct: rx, yPct: ry },
          },
        };
      });
    };

    updatePos(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => updatePos(ev.clientX, ev.clientY);
    const onUp = () => {
      setActiveCanvasDrag(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleRulerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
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

  // Marquee Drag Box Selection across empty timeline area
  function handleTrackAreaPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest("[data-timeline-item='true']") || target.closest("[data-ruler='true']")) {
      return;
    }
    const area = trackAreaRef.current;
    if (!area) return;
    const rect = area.getBoundingClientRect();
    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;
    let dragged = false;

    const onMove = (ev: PointerEvent) => {
      const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      if (Math.abs(curX - startX) > 6 || Math.abs(curY - startY) > 6) {
        dragged = true;
      }
      if (!dragged) return;
      setMarqueeBox({ x1: startX, y1: startY, x2: curX, y2: curY });

      const minSec = (Math.min(startX, curX) / rect.width) * totalSec;
      const maxSec = (Math.max(startX, curX) / rect.width) * totalSec;
      const minY = Math.min(startY, curY);
      const maxY = Math.max(startY, curY);

      // Track vertical bands (approx Y offsets matching track heights):
      // Ruler: 0-28, Hook: 28-64, Assets: 64-100, Clips: 100-164, Subtitles: 164-204
      const nextSel = new Set<string>();
      if (maxY >= 64 && minY <= 100) {
        for (const ov of overlayAssets) {
          if (ov.endSec >= minSec && ov.startSec <= maxSec) {
            nextSel.add(`ov:${ov.id}`);
          }
        }
      }
      if (maxY >= 100 && minY <= 164) {
        for (const blk of clipTimelineBlocks) {
          if (blk.endSec >= minSec && blk.startSec <= maxSec) {
            nextSel.add(`clip:${blk.id}`);
          }
        }
      }
      if (maxY >= 164 && minY <= 204) {
        for (const cap of activeBp.captions) {
          if (cap.endSec >= minSec && cap.startSec <= maxSec) {
            nextSel.add(`cap:${cap.id}`);
          }
        }
      }
      setSelectedKeys(nextSel);
    };

    const onUp = () => {
      setMarqueeBox(null);
      if (!dragged) {
        setSelectedKeys(new Set());
      }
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
    const maxEnd = origEnd + 20;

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

  // Drag clip body horizontally across timeline to reorder clips like CapCut!
  function startClipReorderDrag(
    e: React.PointerEvent<HTMLDivElement>,
    clipIdx: number
  ) {
    if ((e.target as HTMLElement).closest("[data-trim-handle='true']")) return;
    e.stopPropagation();
    const container = trackAreaRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const startX = e.clientX;
    let currentIndex = clipIdx;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < 10) return;
      moved = true;
      setDragReorderClipIdx(currentIndex);
      const pointerSec =
        Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) * totalSec;
      const targetIdx = clipTimelineBlocks.findIndex(
        (b) => pointerSec >= b.startSec && pointerSec <= b.endSec
      );
      if (targetIdx !== -1 && targetIdx !== currentIndex) {
        const fromIdx = currentIndex;
        currentIndex = targetIdx;
        setBlueprint((prev) => {
          if (!prev) return prev;
          const next = [...prev.clips];
          const [item] = next.splice(fromIdx, 1);
          next.splice(targetIdx, 0, item);
          return { ...prev, clips: next };
        });
        setSelectedClipIdx(targetIdx);
        setDragReorderClipIdx(targetIdx);
      }
    };
    const onUp = () => {
      setDragReorderClipIdx(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // Drag Subtitle or Overlay Asset: mode = "move" | "left" | "right"
  function startTimedBlockDrag(
    e: React.PointerEvent<HTMLDivElement>,
    kind: "cap" | "ov",
    itemId: string,
    mode: "move" | "left" | "right"
  ) {
    e.stopPropagation();
    const container = trackAreaRef.current;
    if (!container) return;
    const widthPx = container.getBoundingClientRect().width;
    const startX = e.clientX;
    const orig =
      kind === "cap"
        ? activeBp.captions.find((c) => c.id === itemId)
        : overlayAssets.find((a) => a.id === itemId);
    if (!orig) return;
    const origStart = orig.startSec;
    const origEnd = orig.endSec;
    const dur = Math.max(0.4, origEnd - origStart);

    const onMove = (ev: PointerEvent) => {
      const deltaSec = ((ev.clientX - startX) / widthPx) * totalSec;
      let nextStart = origStart;
      let nextEnd = origEnd;
      if (mode === "move") {
        nextStart = Math.max(0, Math.min(totalSec - dur, origStart + deltaSec));
        nextEnd = nextStart + dur;
      } else if (mode === "left") {
        nextStart = Math.max(0, Math.min(origEnd - 0.4, origStart + deltaSec));
      } else {
        nextEnd = Math.max(origStart + 0.4, Math.min(totalSec, origEnd + deltaSec));
      }
      const s = Number(nextStart.toFixed(1));
      const en = Number(nextEnd.toFixed(1));

      setBlueprint((prev) => {
        if (!prev) return prev;
        if (kind === "cap") {
          return {
            ...prev,
            captions: prev.captions.map((c) =>
              c.id === itemId ? { ...c, startSec: s, endSec: en } : c
            ),
          };
        }
        return {
          ...prev,
          overlayAssets: (prev.overlayAssets || []).map((a) =>
            a.id === itemId ? { ...a, startSec: s, endSec: en } : a
          ),
        };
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
    const startSec = Number(
      Math.min(Math.max(0, totalSec - 1.5), currentSec).toFixed(1)
    );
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
    setSelectedKeys(new Set([`cap:${newId}`]));
    setActiveTab("subtitles");
  }

  async function handleAddVideoClip(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploadingMedia("clip");
    onNotice(null);
    try {
      const [uploaded, rawDur] = await Promise.all([
        uploadMediaFile(file, "raw_input"),
        probeLocalVideoDuration(file),
      ]);
      const clipId = `clip-add-${Date.now()}`;
      const trimEnd = Number(Math.max(1.5, Math.min(rawDur, 8)).toFixed(1));
      setBlueprint((prev) =>
        prev
          ? {
              ...prev,
              clips: [
                ...prev.clips,
                {
                  id: clipId,
                  sourceAssetId: clipId,
                  proxyUrl: `/api/media/${uploaded.r2Key}`,
                  clipRole: "b_roll",
                  trimStartSec: 0,
                  trimEndSec: trimEnd,
                  muted: true,
                  volume: 1,
                  zoomEffect: "slow_zoom_in",
                  overlayBadge: "",
                },
              ],
            }
          : prev
      );
      setSelectedClipIdx(activeBp.clips.length);
      setSelectedKeys(new Set([`clip:${clipId}`]));
      setActiveTab("clips");
      onNotice(
        `Klip video "${file.name}" (${trimEnd}s) ditambahkan ke timeline! Klik Simpan Draft atau Export MP4.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Upload klip video gagal");
    } finally {
      setUploadingMedia(null);
    }
  }

  async function handleAddOverlayAsset(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploadingMedia("asset");
    onNotice(null);
    try {
      const uploaded = await uploadMediaFile(file, "raw_input");
      const assetId = `ov-${Date.now()}`;
      const startSec = Number(
        Math.min(Math.max(0, totalSec - 1), currentSec).toFixed(1)
      );
      const endSec = Number(Math.min(totalSec, startSec + 3.5).toFixed(1));
      const newAsset: VideoOverlayAsset = {
        id: assetId,
        url: `/api/media/${uploaded.r2Key}`,
        r2Key: uploaded.r2Key,
        label: file.name.replace(/\.[^.]+$/, "").slice(0, 40),
        startSec,
        endSec,
        xPct: 50,
        yPct: 36,
        widthPct: 36,
        opacity: 1,
      };
      setBlueprint((prev) =>
        prev
          ? { ...prev, overlayAssets: [...(prev.overlayAssets || []), newAsset] }
          : prev
      );
      setSelectedAssetId(assetId);
      setSelectedKeys(new Set([`ov:${assetId}`]));
      setActiveTab("assets");
      setCanvasDragMode(true);
      onNotice(
        `Aset "${file.name}" ditambahkan! Kamu bisa langsung geser posisinya di layar video sebelah kiri.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Upload aset gambar gagal");
    } finally {
      setUploadingMedia(null);
    }
  }

  async function handleUploadCustomBgm(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploadingMedia("bgm");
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
                bgmCustomUrl: `/api/media/${uploaded.r2Key}`,
                bgmCustomR2Key: uploaded.r2Key,
              },
            }
          : prev
      );
      setActiveTab("audio");
      onNotice(
        `Audio BGM "${file.name}" siap diputar di Live Studio! Klik Simpan Draft atau Export MP4.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Upload musik BGM gagal");
    } finally {
      setUploadingMedia(null);
    }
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

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function saveBlueprint(): Promise<boolean> {
    const res = await fetch(`/api/projects/${projectId}/blueprint`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(activeBp),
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
      onNotice("Perubahan timeline, posisi canvas, aset, & audio berhasil disimpan!");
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
        `Remotion sedang merender MP4 ${exportResolution} (${exportResolution === "720p" ? "720×1280" : "1080×1920"}) sesuai editanmu ($0 biaya AI)...`
      );
      await onRefresh();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Gagal export ulang");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendAiVideoPrompt(customPrompt?: string) {
    const text = (customPrompt ?? aiPrompt).trim();
    if (!text || sendingAiPrompt || isBusy) return;
    setSendingAiPrompt(true);
    onNotice(null);
    try {
      await saveBlueprint();
      const res = await fetch(`/api/projects/${projectId}/edit-video-ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: text }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Gagal mengirim revisi AI video");
      setAiPrompt("");
      onNotice(
        "AI Video Director sedang merevisi timeline & merender ulang MP4 sesuai prompt kamu..."
      );
      await onRefresh();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Revisi AI gagal");
    } finally {
      setSendingAiPrompt(false);
    }
  }

  const sizeMb =
    outputVideoSizeBytes && outputVideoSizeBytes > 0
      ? `${(outputVideoSizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : null;

  const playheadPercent =
    totalSec > 0 ? Math.min(100, (currentSec / totalSec) * 100) : 0;
  const tickStepSec = totalSec > 35 ? 5 : totalSec > 18 ? 2 : 1;
  const rulerTicks: number[] = [];
  for (let t = 0; t <= Math.ceil(totalSec); t += tickStepSec) {
    if (t <= totalSec + 0.05) rulerTicks.push(t);
  }
  const activeBgmInfo = VIDEO_BGM_CATALOG.find((p) => p.id === audioMix.bgmPreset);

  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-[#DCE4DA] bg-white shadow-[0_2px_12px_rgba(16,42,30,0.06)]">
      {/* TOP STUDIO TOOLBAR WITH 720p / 1080p EXPORT DROPDOWN */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#101D17] px-5 py-3 text-white">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#B9F36B] px-3 py-1 text-[11px] font-extrabold text-[#133827]">
            <Sparkles className="h-3 w-3" />
            <span>Kivo Remotion Studio</span>
          </div>
          <span className="rounded-lg bg-white/10 px-2.5 py-1 font-mono text-[11px] text-white/80">
            {exportResolution === "720p" ? "720×1280" : "1080×1920"} • {activeBp.fps}fps •{" "}
            {totalSec.toFixed(1)}s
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

          {/* Export Resolution Dropdown (default 1080p) */}
          <div className="flex items-center overflow-hidden rounded-xl border border-[#B9F36B]/50 bg-[#173024]">
            <select
              aria-label="Resolusi Ekspor MP4"
              value={exportResolution}
              onChange={(e) =>
                setBlueprint((prev) =>
                  prev
                    ? {
                        ...prev,
                        exportResolution: e.target.value as VideoExportResolution,
                      }
                    : prev
                )
              }
              className="bg-transparent px-2.5 py-1.5 text-xs font-bold text-[#B9F36B] outline-none"
            >
              <option value="1080p" className="bg-[#101D17] text-white">
                1080p HD (Default)
              </option>
              <option value="720p" className="bg-[#101D17] text-white">
                720p Cepat
              </option>
            </select>
            <button
              type="button"
              disabled={busyAction !== null || isBusy}
              onClick={handleRerenderVideo}
              className="inline-flex items-center gap-1.5 bg-[#B9F36B] px-3.5 py-1.5 text-xs font-extrabold text-[#133827] transition hover:bg-[#a9e855] disabled:opacity-50"
            >
              {busyAction === "rerender" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Export MP4 ({exportResolution})</span>
            </button>
          </div>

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

      {/* UPPER WORKSPACE: LIVE 9:16 DRAGGABLE STAGE (LEFT) + TABBED INSPECTOR (RIGHT) */}
      <div className="grid lg:grid-cols-12">
        {/* LEFT: LIVE 9:16 REMOTION PLAYER + DIRECT DRAG HANDLES + TRANSPORT */}
        <div className="flex flex-col items-center justify-between border-b border-[#E5E9E2] bg-[#0B1612] p-4 lg:col-span-5 lg:border-b-0 lg:border-r lg:border-white/10">
          {/* Canvas Drag Toggle & Reset */}
          <div className="mb-2.5 flex w-full max-w-[300px] items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => setCanvasDragMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-bold transition ${
                canvasDragMode
                  ? "bg-[#B9F36B]/20 text-[#B9F36B] ring-1 ring-[#B9F36B]/50"
                  : "bg-white/5 text-white/60 hover:text-white"
              }`}
            >
              <Move className="h-3 w-3" />
              <span>{canvasDragMode ? "Geser Posisi: AKTIF" : "Geser Posisi: MATI"}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setBlueprint((prev) =>
                  prev
                    ? {
                        ...prev,
                        layoutPositions: {
                          hook: { ...DEFAULT_VIDEO_LAYOUT_POSITIONS.hook },
                          subtitle: { ...DEFAULT_VIDEO_LAYOUT_POSITIONS.subtitle },
                          cta: { ...DEFAULT_VIDEO_LAYOUT_POSITIONS.cta },
                        },
                      }
                    : prev
                )
              }
              title="Kembalikan posisi Hook, Subtitle, & CTA ke default"
              className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[10px] font-semibold text-white/70 hover:bg-white/15 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" /> Reset Posisi
            </button>
          </div>

          {/* 9:16 Stage Container with Direct Draggable Handles */}
          <div
            ref={stageRef}
            className="relative w-full max-w-[275px] overflow-hidden rounded-2xl border border-white/15 bg-black shadow-2xl"
          >
            <Player
              ref={playerRef}
              component={KivoShortVideo}
              inputProps={{ blueprint: activeBp }}
              durationInFrames={totalFrames}
              fps={activeBp.fps}
              compositionWidth={activeBp.width}
              compositionHeight={activeBp.height}
              loop
              style={{ width: "100%", aspectRatio: "9 / 16" }}
            />

            {/* Transparent Direct Manipulation Layer over Video Canvas (CapCut-style tight bounding boxes, zero blocking labels) */}
            {canvasDragMode && (() => {
              // Hitung ukuran kotak proporsional agar pas persis membungkus elemen di kanvas 1080x1920
              const hookHeadlineLines = Math.max(
                1,
                Math.ceil((activeBp.hookOverlay.headline || "").length / 18)
              );
              const hookPxH =
                72 +
                (activeBp.hookOverlay.eyebrow ? 58 : 0) +
                hookHeadlineLines * 72 +
                (activeBp.hookOverlay.subheadline ? 60 : 0);
              const hookHeightPct = Math.min(30, Math.max(10, (hookPxH / 1920) * 100));

              const subText = activeCaptionNow?.text || "";
              const charsPerLine =
                activeBp.subtitleStyle === "kinetic_pop"
                  ? 17
                  : activeBp.subtitleStyle === "minimal_editorial"
                    ? 24
                    : 21;
              const subLines = Math.max(1, Math.ceil(subText.length / charsPerLine));
              const subWidthPct = Math.min(
                86,
                Math.max(
                  28,
                  subLines > 1
                    ? 86
                    : (subText.length / charsPerLine) * 84 + 10
                )
              );
              const subLinePx =
                activeBp.subtitleStyle === "kinetic_pop" ? 68 : 56;
              const subPadPx =
                activeBp.subtitleStyle === "kinetic_pop" ? 18 : 44;
              const subHeightPct = Math.min(
                24,
                Math.max(5.5, ((subLines * subLinePx + subPadPx) / 1920) * 100)
              );

              const ctaHeightPct = activeBp.ctaOverlay.headline ? 21 : 16;

              return (
                <div className="pointer-events-none absolute inset-0 z-20">
                  {/* Center Snap Guide when dragging near 50% */}
                  {activeCanvasDrag?.snappedCenter && (
                    <div className="absolute top-0 bottom-0 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-[#B9F36B]" />
                  )}

                  {/* Draggable Hook Bounding Box */}
                  {hookVisibleNow && (
                    <div
                      onPointerDown={(e) =>
                        startCanvasElementDrag(e, { kind: "hook", label: "Hook" })
                      }
                      style={{
                        left: `${hookPos.xPct}%`,
                        top: `${hookPos.yPct}%`,
                        width: "86%",
                        height: `${hookHeightPct}%`,
                      }}
                      title="Seret untuk menggeser posisi Hook"
                      className={`group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 cursor-move rounded-lg border border-dashed bg-transparent transition ${
                        activeCanvasDrag?.label === "Hook"
                          ? "border-amber-400"
                          : "border-white/35 hover:border-amber-400"
                      }`}
                    >
                      <span className="pointer-events-none absolute -top-1 -left-1 h-2 w-2 rounded-sm border border-amber-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -top-1 -right-1 h-2 w-2 rounded-sm border border-amber-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -left-1 h-2 w-2 rounded-sm border border-amber-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -right-1 h-2 w-2 rounded-sm border border-amber-400 bg-white opacity-0 transition group-hover:opacity-100" />
                    </div>
                  )}

                  {/* Draggable Subtitle Bounding Box (exact text size, 100% clear inside) */}
                  {activeCaptionNow && !ctaVisibleNow && (
                    <div
                      onPointerDown={(e) =>
                        startCanvasElementDrag(e, {
                          kind: "subtitle",
                          label: "Subtitle",
                        })
                      }
                      style={{
                        left: `${subtitlePos.xPct}%`,
                        top: `${subtitlePos.yPct}%`,
                        width: `${subWidthPct}%`,
                        height: `${subHeightPct}%`,
                      }}
                      title="Seret untuk menggeser posisi Subtitle"
                      className={`group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 cursor-move rounded-md border border-dashed bg-transparent transition ${
                        activeCanvasDrag?.label === "Subtitle"
                          ? "border-sky-400"
                          : "border-white/35 hover:border-sky-400"
                      }`}
                    >
                      <span className="pointer-events-none absolute -top-1 -left-1 h-2 w-2 rounded-sm border border-sky-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -top-1 -right-1 h-2 w-2 rounded-sm border border-sky-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -left-1 h-2 w-2 rounded-sm border border-sky-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -right-1 h-2 w-2 rounded-sm border border-sky-400 bg-white opacity-0 transition group-hover:opacity-100" />
                    </div>
                  )}

                  {/* Draggable CTA Bounding Box */}
                  {ctaVisibleNow && (
                    <div
                      onPointerDown={(e) =>
                        startCanvasElementDrag(e, { kind: "cta", label: "CTA" })
                      }
                      style={{
                        left: `${ctaPos.xPct}%`,
                        top: `${ctaPos.yPct}%`,
                        width: "84%",
                        height: `${ctaHeightPct}%`,
                      }}
                      title="Seret untuk menggeser posisi CTA"
                      className={`group pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 cursor-move rounded-lg border border-dashed bg-transparent transition ${
                        activeCanvasDrag?.label === "CTA"
                          ? "border-[#B9F36B]"
                          : "border-white/35 hover:border-[#B9F36B]"
                      }`}
                    >
                      <span className="pointer-events-none absolute -top-1 -left-1 h-2 w-2 rounded-sm border border-[#B9F36B] bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -top-1 -right-1 h-2 w-2 rounded-sm border border-[#B9F36B] bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -left-1 h-2 w-2 rounded-sm border border-[#B9F36B] bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -right-1 h-2 w-2 rounded-sm border border-[#B9F36B] bg-white opacity-0 transition group-hover:opacity-100" />
                    </div>
                  )}

                  {/* Draggable Overlay Assets / Stickers (exact width, zero floating text pill) */}
                  {visibleAssetsNow.map((asset) => (
                    <div
                      key={asset.id}
                      onPointerDown={(e) => {
                        setSelectedAssetId(asset.id);
                        setActiveTab("assets");
                        startCanvasElementDrag(e, {
                          kind: "asset",
                          assetId: asset.id,
                          label: asset.label || "Aset",
                        });
                      }}
                      style={{
                        left: `${asset.xPct}%`,
                        top: `${asset.yPct}%`,
                        width: `${asset.widthPct}%`,
                      }}
                      title={`Seret untuk menggeser ${asset.label}`}
                      className={`group pointer-events-auto absolute aspect-square -translate-x-1/2 -translate-y-1/2 cursor-move rounded-md border border-dashed bg-transparent transition ${
                        selectedAssetId === asset.id ||
                        activeCanvasDrag?.label === asset.label
                          ? "border-fuchsia-400"
                          : "border-white/35 hover:border-fuchsia-400"
                      }`}
                    >
                      <span className="pointer-events-none absolute -top-1 -left-1 h-2 w-2 rounded-sm border border-fuchsia-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -top-1 -right-1 h-2 w-2 rounded-sm border border-fuchsia-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -left-1 h-2 w-2 rounded-sm border border-fuchsia-400 bg-white opacity-0 transition group-hover:opacity-100" />
                      <span className="pointer-events-none absolute -bottom-1 -right-1 h-2 w-2 rounded-sm border border-fuchsia-400 bg-white opacity-0 transition group-hover:opacity-100" />
                    </div>
                  ))}

                  {/* Live Drag Coordinates Pill (muncul HANYA saat sedang diseret) */}
                  {activeCanvasDrag && (
                    <div className="absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-black/80 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#B9F36B] shadow">
                      X {activeCanvasDrag.xPct}% • Y {activeCanvasDrag.yPct}%
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Custom Studio Transport Controls */}
          <div className="mt-3.5 flex w-full max-w-[340px] items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white">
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
                title={isPlaying ? "Pause (Space)" : "Play (Space)"}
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

        {/* RIGHT: TABBED STUDIO INSPECTOR (INCLUDING AI REVISION PROMPT!) */}
        <div className="flex flex-col bg-white lg:col-span-7">
          <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E5E9E2] bg-[#FAFBF9] px-4 pt-2.5">
            {(
              [
                { id: "ai", label: "Revisi AI", icon: Wand2 },
                { id: "clips", label: `Klip (${activeBp.clips.length})`, icon: Scissors },
                { id: "subtitles", label: `Subtitle (${activeBp.captions.length})`, icon: Type },
                { id: "assets", label: `Aset (${overlayAssets.length})`, icon: ImagePlus },
                { id: "audio", label: "Audio & TTS", icon: Sliders },
                { id: "caption", label: "Caption", icon: FileText },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-t-xl border-b-2 px-3 py-2 text-xs font-bold transition ${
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

          <div className="flex-1 overflow-y-auto p-5" style={{ maxHeight: 500 }}>
            {/* TAB 0: REVISI AI VIDEO PROMPT */}
            {activeTab === "ai" && (
              <div className="flex h-full flex-col justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#14261D]">
                    Revisi Video Ulang dengan Prompt AI
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#6B7F74]">
                    Perintahkan AI Video Director untuk memotong ulang tempo, mengganti hook,
                    memperbaiki subtitle, transisi, atau musik — lalu Kivo otomatis sinkron TTS &amp; render MP4 baru.
                  </p>
                </div>

                {/* Chat Thread */}
                <div className="max-h-60 space-y-2.5 overflow-y-auto rounded-xl border border-[#E5E9E2] bg-[#F9FAF8] p-3.5">
                  {videoRevisions.length === 0 && !isBusy ? (
                    <div className="space-y-2.5">
                      <div className="rounded-xl border border-[#E2EAE0] bg-white p-3 text-xs leading-relaxed text-[#2E4338]">
                        Tulis prompt revisi di bawah atau pilih salah satu perintah cepat ini:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_VIDEO_AI_PROMPTS.map((p) => (
                          <button
                            key={p}
                            type="button"
                            disabled={sendingAiPrompt || isBusy}
                            onClick={() => handleSendAiVideoPrompt(p)}
                            className="rounded-xl border border-[#D4E4D3] bg-[#EDF4EC] px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#165A3A] transition hover:bg-[#DFF0DD] disabled:opacity-50"
                          >
                            + {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      {videoRevisions.map((rev) => (
                        <div key={rev.id} className="space-y-1.5">
                          <div className="flex justify-end">
                            <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#133827] px-3 py-2 text-xs text-white">
                              {rev.instruction}
                            </div>
                          </div>
                          <div className="flex justify-start">
                            <div
                              className={`max-w-[90%] rounded-2xl rounded-tl-sm border px-3 py-2 text-xs ${
                                rev.status === "completed"
                                  ? "border-[#D4E4D3] bg-white text-[#14261D]"
                                  : "border-red-200 bg-red-50 text-red-900"
                              }`}
                            >
                              <div className="mb-0.5 flex items-center gap-1 text-[10px] font-bold">
                                {rev.status === "completed" ? (
                                  <>
                                    <CheckCircle2 className="h-3 w-3 text-[#1D7A4F]" />
                                    <span className="text-[#1D7A4F]">
                                      Timeline direvisi &amp; dirender
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <AlertTriangle className="h-3 w-3 text-red-600" />
                                    <span className="text-red-700">Gagal</span>
                                  </>
                                )}
                              </div>
                              <p>{rev.summary}</p>
                            </div>
                          </div>
                        </div>
                      ))}
                      {isBusy && (
                        <div className="flex items-center gap-2 rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] px-3 py-2 text-xs font-semibold text-[#165A3A]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D7A4F]" />
                          <span>
                            {busyStepText || "AI sedang merevisi video..."} (
                            {busyProgressPct}%)
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  <div ref={chatEndRef} />
                </div>

                {/* Prompt Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSendAiVideoPrompt();
                  }}
                  className="flex items-end gap-2"
                >
                  <textarea
                    rows={2}
                    value={aiPrompt}
                    disabled={sendingAiPrompt || isBusy}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendAiVideoPrompt();
                      }
                    }}
                    placeholder='Tulis instruksi edit ulang untuk AI (mis. "Potong video jadi 15 detik super cepat, ganti hook lebih bikin penasaran, subtitle Kinetic Pop")...'
                    className="flex-1 resize-none rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={!aiPrompt.trim() || sendingAiPrompt || isBusy}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-4 text-xs font-bold text-white transition hover:bg-[#16633F] disabled:opacity-50"
                  >
                    {sendingAiPrompt ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>Revisi AI</span>
                  </button>
                </form>
              </div>
            )}

            {/* TAB 1: CLIPS INSPECTOR */}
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
                      Geser klip di timeline bawah untuk ubah urutan, atau seret
                      tepi kiri/kanan klip untuk trim.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={clampedSelectedClipIdx === 0}
                      onClick={() => moveClip(clampedSelectedClipIdx, -1)}
                      title="Pindah ke kiri"
                      className="rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#14261D] hover:bg-[#EDF4EC] disabled:opacity-40"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={clampedSelectedClipIdx === activeBp.clips.length - 1}
                      onClick={() => moveClip(clampedSelectedClipIdx, 1)}
                      title="Pindah ke kanan"
                      className="rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#14261D] hover:bg-[#EDF4EC] disabled:opacity-40"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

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
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 font-mono text-xs text-[#14261D]"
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
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 font-mono text-xs text-[#14261D]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Badge Layar Klip
                    </label>
                    <input
                      value={selectedClip.overlayBadge || ""}
                      placeholder="mis. STEP 1, BEFORE"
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
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 text-xs text-[#14261D]"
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
                      className="w-full rounded-xl border border-[#DCE2D9] bg-white px-3 py-2 text-xs font-medium text-[#14261D]"
                    >
                      <option value="none">Diam (Statis)</option>
                      <option value="slow_zoom_in">Slow Zoom In</option>
                      <option value="slow_zoom_out">Slow Zoom Out</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-[#E5E9E2] bg-white px-3 py-2 sm:col-span-2">
                    <span className="text-xs font-semibold text-[#14261D]">
                      Audio Asli Klip #{clampedSelectedClipIdx + 1}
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
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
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

                <div className="rounded-xl border border-[#E5E9E2] bg-white p-4">
                  <label className="mb-1.5 block text-xs font-bold text-[#14261D]">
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
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2 text-xs font-medium text-[#14261D]"
                  >
                    <option value="auto_mix">Dinamis Otomatis (Slide + Fade + Wipe)</option>
                    <option value="slide">Slide Geser Halus</option>
                    <option value="fade">Crossfade Sinematik</option>
                    <option value="wipe">Wipe Sapu Cepat</option>
                    <option value="flip">Flip 3D Dinamis</option>
                    <option value="none">Hard Cut (Tanpa Transisi)</option>
                  </select>
                </div>
              </div>
            )}

            {/* TAB 2: SUBTITLES & HOOK */}
            {activeTab === "subtitles" && (
              <div className="space-y-4">
                <div className="grid gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      ["bold_pill", "Bold Pill", "Kapsul gelap + aksen GSM"],
                      ["kinetic_pop", "Kinetic Pop", "Kapital besar ala TikTok"],
                      ["minimal_editorial", "Minimal Editorial", "Kartu putih bersih"],
                    ] as const
                  ).map(([val, label, desc]) => {
                    const active = activeBp.subtitleStyle === val;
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
                        <div className="text-xs font-bold text-[#14261D]">{label}</div>
                        <div className="mt-0.5 text-[10px] text-[#6B7F74]">{desc}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="grid gap-2.5 rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] p-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#2E4338]">
                      Label Hook (Eyebrow)
                    </label>
                    <input
                      value={activeBp.hookOverlay.eyebrow || ""}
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
                      value={activeBp.hookOverlay.headline}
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
                      value={activeBp.ctaOverlay.headline || ""}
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
                      value={activeBp.ctaOverlay.buttonLabel}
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

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-xs font-bold text-[#14261D]">
                      Daftar Subtitle (Klik loncat playhead • Geser di layar kiri untuk pindah posisi)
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
                    {activeBp.captions.map((cap, idx) => {
                      const isSel = selectedCaptionId === cap.id;
                      return (
                        <div
                          key={cap.id}
                          onClick={() => {
                            setSelectedCaptionId(cap.id);
                            setSelectedKeys(new Set([`cap:${cap.id}`]));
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

            {/* TAB 3: OVERLAY ASSETS / STICKERS */}
            {activeTab === "assets" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#14261D]">
                      Aset Gambar / Stiker Overlay ({overlayAssets.length})
                    </h3>
                    <p className="text-[11px] text-[#6B7F74]">
                      Unggah foto produk PNG, stiker promo, atau badge — lalu geser
                      langsung di layar video sebelah kiri.
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#16633F]">
                    {uploadingMedia === "asset" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    <span>+ Tambah Aset PNG/JPG</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleAddOverlayAsset(e.target.files)}
                    />
                  </label>
                </div>

                {overlayAssets.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#D8E0D5] bg-[#FAFBF9] p-6 text-center text-xs text-[#6B7F74]">
                    Belum ada aset overlay. Klik <strong>+ Tambah Aset PNG/JPG</strong>{" "}
                    untuk menempelkan gambar/stiker di atas video.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedAsset && (
                      <div className="rounded-xl border border-[#CBE0CA] bg-[#EDF4EC]/50 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <img
                              src={selectedAsset.url}
                              alt={selectedAsset.label}
                              className="h-10 w-10 rounded-lg border border-[#DCE2D9] bg-white object-contain p-0.5"
                            />
                            <div>
                              <div className="text-xs font-bold text-[#14261D]">
                                {selectedAsset.label}
                              </div>
                              <div className="font-mono text-[10px] text-[#5B6F64]">
                                Posisi X {selectedAsset.xPct}% • Y {selectedAsset.yPct}% •{" "}
                                {selectedAsset.startSec}s–{selectedAsset.endSec}s
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setBlueprint((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      overlayAssets: (prev.overlayAssets || []).filter(
                                        (a) => a.id !== selectedAsset.id
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50"
                          >
                            Hapus Aset
                          </button>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <div className="mb-1 flex justify-between text-[11px] font-semibold text-[#2E4338]">
                              <span>Ukuran Lebar</span>
                              <span>{selectedAsset.widthPct}%</span>
                            </div>
                            <input
                              type="range"
                              min={12}
                              max={85}
                              step={1}
                              value={selectedAsset.widthPct}
                              onChange={(e) =>
                                setBlueprint((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        overlayAssets: (prev.overlayAssets || []).map(
                                          (a) =>
                                            a.id === selectedAsset.id
                                              ? { ...a, widthPct: Number(e.target.value) }
                                              : a
                                        ),
                                      }
                                    : prev
                                )
                              }
                              className="w-full accent-[#1D7A4F]"
                            />
                          </div>
                          <div>
                            <div className="mb-1 flex justify-between text-[11px] font-semibold text-[#2E4338]">
                              <span>Transparansi (Opacity)</span>
                              <span>{Math.round((selectedAsset.opacity ?? 1) * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0.2}
                              max={1}
                              step={0.05}
                              value={selectedAsset.opacity ?? 1}
                              onChange={(e) =>
                                setBlueprint((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        overlayAssets: (prev.overlayAssets || []).map(
                                          (a) =>
                                            a.id === selectedAsset.id
                                              ? { ...a, opacity: Number(e.target.value) }
                                              : a
                                        ),
                                      }
                                    : prev
                                )
                              }
                              className="w-full accent-[#1D7A4F]"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: AUDIO & TTS */}
            {activeTab === "audio" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#E5E9E2] bg-[#FAFBF9] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-[#14261D]">
                        Suara Narator AI (Edge Neural TTS • Gratis)
                      </h4>
                      <p className="text-[11px] text-[#6B7F74]">
                        Otomatis membacakan subtitle &amp; sinkron saat Export MP4.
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

                <div className="rounded-xl border border-[#E5E9E2] bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-[#14261D]">
                      Musik Latar (BGM) &amp; Sound Effects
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
                      title="Upload MP3/WAV sendiri"
                      className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#DCE2D9] bg-white text-[#5B6F64] hover:border-[#1D7A4F] hover:text-[#1D7A4F]"
                    >
                      {uploadingMedia === "bgm" ? (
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
                      <div className="mb-1 flex justify-between text-[11px] font-semibold text-[#2E4338]">
                        <span>Volume BGM</span>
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
                        className="w-full accent-[#1D7A4F]"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] font-semibold text-[#2E4338]">
                        <span>Volume SFX</span>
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
                        className="w-full accent-[#1D7A4F]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: CAPTION */}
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
                        [activeBp.caption, "", activeBp.hashtags.join(" ")]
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
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={activeBp.caption}
                  onChange={(e) =>
                    setBlueprint((prev) =>
                      prev ? { ...prev, caption: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] p-3 text-xs leading-relaxed text-[#14261D]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {activeBp.hashtags.map((tag) => (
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

      {/* BOTTOM DOCK: CAPCUT-STYLE MULTI-TRACK VISUAL TIMELINE + ADD MEDIA + SELECTION TOOLS */}
      <div className="border-t border-white/10 bg-[#101D17] text-white">
        {/* Timeline Action & Add Media Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5 text-[11px]">
          {/* Left: Add Media Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-200 transition hover:bg-emerald-500/30">
              {uploadingMedia === "clip" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Video className="h-3 w-3" />
              )}
              <span>+ Klip Video</span>
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                className="hidden"
                onChange={(e) => handleAddVideoClip(e.target.files)}
              />
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/15 px-2.5 py-1 font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/30">
              {uploadingMedia === "asset" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ImagePlus className="h-3 w-3" />
              )}
              <span>+ Aset</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleAddOverlayAsset(e.target.files)}
              />
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-lime-400/40 bg-lime-500/15 px-2.5 py-1 font-bold text-lime-200 transition hover:bg-lime-500/30">
              {uploadingMedia === "bgm" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Music className="h-3 w-3" />
              )}
              <span>+ Audio</span>
              <input
                type="file"
                accept="audio/mpeg,audio/mp3,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a"
                className="hidden"
                onChange={(e) => handleUploadCustomBgm(e.target.files)}
              />
            </label>

            <button
              type="button"
              onClick={addCaptionAtPlayhead}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-bold text-sky-200 transition hover:bg-sky-500/30"
            >
              <Type className="h-3 w-3" /> + Subtitle
            </button>
          </div>

          {/* Right: Selection, Split, Duplicate, Delete, & Zoom */}
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedKeys.size > 0 && (
              <span className="rounded-md bg-[#B9F36B]/20 px-2 py-1 font-bold text-[#B9F36B]">
                {selectedKeys.size} terpilih
              </span>
            )}

            <button
              type="button"
              onClick={handleSplitAtPlayhead}
              title="Potong klip di posisi playhead (Shortcut: S)"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-semibold text-white hover:bg-white/15"
            >
              <Scissors className="h-3 w-3 text-[#B9F36B]" /> Split (S)
            </button>

            <button
              type="button"
              disabled={selectedKeys.size === 0}
              onClick={handleDuplicateSelected}
              title="Duplikat item terpilih"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 font-semibold text-white hover:bg-white/15 disabled:opacity-40"
            >
              <CopyPlus className="h-3 w-3" />
            </button>

            <button
              type="button"
              disabled={selectedKeys.size === 0}
              onClick={handleDeleteSelected}
              title="Hapus item terpilih (Shortcut: Delete)"
              className="inline-flex items-center gap-1 rounded-lg border border-red-400/30 bg-red-500/15 px-2 py-1 font-semibold text-red-200 hover:bg-red-500/30 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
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

        {/* Scrollable Multi-Track Canvas with Marquee Box Selection */}
        <div className="overflow-x-auto">
          <div
            className="flex min-w-[700px]"
            style={{ width: `${timelineZoom * 100}%` }}
          >
            {/* Track Labels */}
            <div className="w-28 shrink-0 border-r border-white/10 bg-[#0D1813] text-[10px] font-bold uppercase tracking-wider text-white/60">
              <div className="flex h-7 items-center border-b border-white/10 px-3 text-[#B9F36B]">
                Waktu
              </div>
              <div className="flex h-9 items-center gap-1.5 border-b border-white/10 px-3">
                <Sparkles className="h-3 w-3 text-amber-400" /> Hook/CTA
              </div>
              <div className="flex h-9 items-center gap-1.5 border-b border-white/10 px-3">
                <ImagePlus className="h-3 w-3 text-fuchsia-400" /> Aset
              </div>
              <div className="flex h-16 items-center gap-1.5 border-b border-white/10 px-3">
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

            {/* Interactive Tracks Area */}
            <div
              ref={trackAreaRef}
              onPointerDown={handleTrackAreaPointerDown}
              className="relative flex-1 select-none"
            >
              {/* Ruler */}
              <div
                data-ruler="true"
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
                  data-timeline-item="true"
                  onClick={() => {
                    setActiveTab("subtitles");
                    seekToSec(0);
                  }}
                  style={{
                    left: "0%",
                    width: `${Math.min(100, (activeBp.hookOverlay.durationSec / totalSec) * 100)}%`,
                  }}
                  className="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-md border border-amber-400/50 bg-amber-500/20 px-2 text-left text-[10px] font-bold text-amber-200 hover:bg-amber-500/35"
                >
                  <span className="truncate">HOOK: {activeBp.hookOverlay.headline}</span>
                </button>
                <button
                  type="button"
                  data-timeline-item="true"
                  onClick={() => {
                    setActiveTab("subtitles");
                    seekToSec(ctaStartSec);
                  }}
                  style={{
                    left: `${(ctaStartSec / totalSec) * 100}%`,
                    width: `${Math.min(100, (activeBp.ctaOverlay.durationSec / totalSec) * 100)}%`,
                  }}
                  className="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded-md border border-amber-300/40 bg-amber-400/15 px-2 text-left text-[10px] font-semibold text-amber-100 hover:bg-amber-400/30"
                >
                  <span className="truncate">CTA: {activeBp.ctaOverlay.buttonLabel}</span>
                </button>
              </div>

              {/* TRACK 2: OVERLAY ASSETS / STICKERS */}
              <div className="relative h-9 border-b border-white/10 bg-[#0F1D17]">
                {overlayAssets.length === 0 && (
                  <div className="pointer-events-none flex h-full items-center px-3 text-[10px] text-white/30">
                    Klik + Aset di atas untuk menambahkan gambar/stiker overlay • Seret area kosong untuk seleksi kotak
                  </div>
                )}
                {overlayAssets.map((ov) => {
                  const leftPct = Math.max(0, (ov.startSec / totalSec) * 100);
                  const widthPct = Math.max(2.5, ((ov.endSec - ov.startSec) / totalSec) * 100);
                  const key = `ov:${ov.id}`;
                  const isSel = selectedKeys.has(key);
                  return (
                    <div
                      key={ov.id}
                      data-timeline-item="true"
                      onClick={(e) => {
                        e.stopPropagation();
                        selectTimelineKey(key, e.shiftKey);
                        setSelectedAssetId(ov.id);
                        setActiveTab("assets");
                        seekToSec(ov.startSec);
                      }}
                      onPointerDown={(e) => startTimedBlockDrag(e, "ov", ov.id, "move")}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className={`group absolute top-1 bottom-1 flex cursor-grab active:cursor-grabbing items-center overflow-hidden rounded-md border px-2 text-[10px] ${
                        isSel
                          ? "z-20 border-[#B9F36B] bg-fuchsia-600/50 text-white"
                          : "border-fuchsia-400/45 bg-fuchsia-700/30 text-fuchsia-100 hover:bg-fuchsia-600/40"
                      }`}
                    >
                      <div
                        onPointerDown={(e) => startTimedBlockDrag(e, "ov", ov.id, "left")}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-fuchsia-200/40 opacity-75 hover:bg-[#B9F36B]"
                      />
                      <span className="truncate pl-1 font-semibold">{ov.label}</span>
                      <div
                        onPointerDown={(e) => startTimedBlockDrag(e, "ov", ov.id, "right")}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-fuchsia-200/40 opacity-75 hover:bg-[#B9F36B]"
                      />
                    </div>
                  );
                })}
              </div>

              {/* TRACK 3: CAPCUT-STYLE VIDEO CLIPS WITH FILMSTRIP PREVIEWS */}
              <div className="relative h-16 border-b border-white/10 bg-[#12221B]">
                {clipTimelineBlocks.map((blk) => {
                  const clip = activeBp.clips[blk.index];
                  const leftPct = (blk.startSec / totalSec) * 100;
                  const widthPct = Math.max(
                    3.5,
                    ((blk.endSec - blk.startSec) / totalSec) * 100
                  );
                  const key = `clip:${clip.id}`;
                  const isSel = selectedKeys.has(key);
                  return (
                    <VideoClipBlock
                      key={clip.id}
                      clip={clip}
                      index={blk.index}
                      leftPct={leftPct}
                      widthPct={widthPct}
                      durationSec={blk.durationSec}
                      isSelected={isSel}
                      isDraggingReorder={dragReorderClipIdx === blk.index}
                      onSelect={(e) => {
                        e.stopPropagation();
                        selectTimelineKey(key, e.shiftKey);
                        setSelectedClipIdx(blk.index);
                        setActiveTab("clips");
                        seekToSec(blk.startSec);
                      }}
                      onTrimStartDown={(e) =>
                        startClipTrimDrag(e, blk.index, "left")
                      }
                      onTrimEndDown={(e) =>
                        startClipTrimDrag(e, blk.index, "right")
                      }
                      onBodyPointerDown={(e) =>
                        startClipReorderDrag(e, blk.index)
                      }
                    />
                  );
                })}
              </div>

              {/* TRACK 4: SUBTITLES (DRAG BODY TO MOVE, DRAG EDGES TO TRIM) */}
              <div className="relative h-10 border-b border-white/10 bg-[#0F1D17]">
                {activeBp.captions.map((cap) => {
                  const leftPct = Math.max(0, (cap.startSec / totalSec) * 100);
                  const widthPct = Math.max(
                    2.5,
                    ((cap.endSec - cap.startSec) / totalSec) * 100
                  );
                  const key = `cap:${cap.id}`;
                  const isSel = selectedKeys.has(key);
                  return (
                    <div
                      key={cap.id}
                      data-timeline-item="true"
                      onClick={(e) => {
                        e.stopPropagation();
                        selectTimelineKey(key, e.shiftKey);
                        setSelectedCaptionId(cap.id);
                        setActiveTab("subtitles");
                        seekToSec(cap.startSec);
                      }}
                      onPointerDown={(e) => startTimedBlockDrag(e, "cap", cap.id, "move")}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className={`group absolute top-1.5 bottom-1.5 flex cursor-grab active:cursor-grabbing items-center overflow-hidden rounded-md border px-2 text-[10px] transition ${
                        isSel
                          ? "z-20 border-[#B9F36B] bg-sky-500/55 text-white shadow-[0_0_0_1px_#B9F36B]"
                          : "border-sky-400/35 bg-sky-600/25 text-sky-100 hover:bg-sky-500/35"
                      }`}
                    >
                      <div
                        onPointerDown={(e) =>
                          startTimedBlockDrag(e, "cap", cap.id, "left")
                        }
                        title="Geser awal subtitle"
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-sky-200/40 opacity-75 hover:bg-[#B9F36B]"
                      />
                      <span className="truncate pl-1 font-medium">{cap.text}</span>
                      <div
                        onPointerDown={(e) =>
                          startTimedBlockDrag(e, "cap", cap.id, "right")
                        }
                        title="Geser akhir subtitle"
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-sky-200/40 opacity-75 hover:bg-[#B9F36B]"
                      />
                    </div>
                  );
                })}
              </div>

              {/* TRACK 5: VOICEOVER TTS */}
              <div
                data-timeline-item="true"
                onClick={() => setActiveTab("audio")}
                className="relative flex h-9 cursor-pointer items-center border-b border-white/10 bg-[#12221B] px-2"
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

              {/* TRACK 6: BGM & SFX MARKERS */}
              <div
                data-timeline-item="true"
                onClick={() => setActiveTab("audio")}
                className="relative flex h-9 cursor-pointer items-center bg-[#0F1D17] px-2"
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
                    Tanpa BGM — klik + Audio untuk unggah musik
                  </span>
                )}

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

              {/* MARQUEE SELECTION RECTANGLE */}
              {marqueeBox && (
                <div
                  style={{
                    left: Math.min(marqueeBox.x1, marqueeBox.x2),
                    top: Math.min(marqueeBox.y1, marqueeBox.y2),
                    width: Math.abs(marqueeBox.x2 - marqueeBox.x1),
                    height: Math.abs(marqueeBox.y2 - marqueeBox.y1),
                  }}
                  className="pointer-events-none absolute z-30 rounded border border-[#B9F36B] bg-[#B9F36B]/15"
                />
              )}

              {/* LIVE PLAYHEAD LINE ACROSS ALL 6 TRACKS */}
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
