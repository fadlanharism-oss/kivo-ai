"use client";

import type React from "react";
import { VolumeX, GripVertical } from "lucide-react";
import type { VideoClipSegment } from "@studio/shared";
import { useClipFilmstrip } from "@/hooks/useClipFilmstrip";

interface VideoClipBlockProps {
  clip: VideoClipSegment;
  index: number;
  leftPct: number;
  widthPct: number;
  durationSec: number;
  isSelected: boolean;
  isDraggingReorder: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onTrimStartDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onTrimEndDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onBodyPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export function VideoClipBlock({
  clip,
  index,
  leftPct,
  widthPct,
  durationSec,
  isSelected,
  isDraggingReorder,
  onSelect,
  onTrimStartDown,
  onTrimEndDown,
  onBodyPointerDown,
}: VideoClipBlockProps) {
  const frames = useClipFilmstrip(
    clip.proxyUrl,
    clip.trimStartSec,
    clip.trimEndSec,
    5
  );

  return (
    <div
      data-timeline-item="true"
      onClick={onSelect}
      onPointerDown={onBodyPointerDown}
      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
      className={`group absolute top-1 bottom-1 flex cursor-grab active:cursor-grabbing select-none overflow-hidden rounded-lg border-2 transition-shadow ${
        isDraggingReorder ? "z-30 opacity-85 scale-[1.02]" : ""
      } ${
        isSelected
          ? "z-20 border-[#B9F36B] shadow-[0_0_0_2px_rgba(185,243,107,0.35)]"
          : "border-emerald-400/45 hover:border-emerald-300/80"
      }`}
    >
      {/* CapCut-style Video Filmstrip Thumbnails */}
      <div className="pointer-events-none absolute inset-0 flex bg-[#14291F]">
        {frames.length > 0 ? (
          frames.map((src, fIdx) => (
            <img
              key={fIdx}
              src={src}
              alt=""
              draggable={false}
              className="h-full flex-1 object-cover opacity-90"
            />
          ))
        ) : (
          <div className="h-full w-full bg-gradient-to-r from-emerald-950 via-emerald-900/70 to-emerald-950" />
        )}
        {/* Subtle readability scrim */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/15 to-black/70" />
      </div>

      {/* Left Trim Grip */}
      <div
        data-trim-handle="true"
        onPointerDown={onTrimStartDown}
        onClick={(e) => e.stopPropagation()}
        title="Geser tepi kiri untuk trim awal klip"
        className={`relative z-20 flex h-full w-2.5 shrink-0 cursor-ew-resize items-center justify-center transition ${
          isSelected
            ? "bg-[#B9F36B] text-[#133827]"
            : "bg-black/45 text-white/70 opacity-75 group-hover:opacity-100 hover:bg-[#B9F36B] hover:text-[#133827]"
        }`}
      >
        <span className="h-3.5 w-0.5 rounded-full bg-current" />
      </div>

      {/* Clip Label & Info */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between px-1.5 py-1">
        <div className="flex items-center justify-between gap-1">
          <span className="inline-flex items-center gap-0.5 truncate rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
            <GripVertical className="h-2.5 w-2.5 shrink-0 text-[#B9F36B]" />
            <span className="text-[#B9F36B]">#{index + 1}</span>
            <span className="truncate capitalize">
              {clip.clipRole.replace("_", " ")}
            </span>
          </span>
          {clip.muted && (
            <VolumeX className="h-3 w-3 shrink-0 rounded bg-black/60 p-0.5 text-white/85" />
          )}
        </div>

        <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-white/90">
          <span className="rounded bg-black/60 px-1 py-0.5">
            {durationSec.toFixed(1)}s
          </span>
          {clip.overlayBadge && (
            <span className="truncate rounded bg-[#1D7A4F]/90 px-1 py-0.5 font-sans font-bold text-white">
              {clip.overlayBadge}
            </span>
          )}
        </div>
      </div>

      {/* Right Trim Grip */}
      <div
        data-trim-handle="true"
        onPointerDown={onTrimEndDown}
        onClick={(e) => e.stopPropagation()}
        title="Geser tepi kanan untuk trim akhir klip"
        className={`relative z-20 flex h-full w-2.5 shrink-0 cursor-ew-resize items-center justify-center transition ${
          isSelected
            ? "bg-[#B9F36B] text-[#133827]"
            : "bg-black/45 text-white/70 opacity-75 group-hover:opacity-100 hover:bg-[#B9F36B] hover:text-[#133827]"
        }`}
      >
        <span className="h-3.5 w-0.5 rounded-full bg-current" />
      </div>
    </div>
  );
}
