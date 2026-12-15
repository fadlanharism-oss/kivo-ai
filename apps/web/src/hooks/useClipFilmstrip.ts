"use client";

import { useEffect, useState } from "react";

const filmstripCache = new Map<string, string[]>();
const inflightRequests = new Map<string, Promise<string[]>>();

async function extractVideoFrames(
  videoUrl: string,
  trimStartSec: number,
  trimEndSec: number,
  frameCount: number
): Promise<string[]> {
  if (typeof window === "undefined" || !videoUrl) return [];

  return new Promise<string[]>((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    video.preload = "auto";

    let settled = false;
    const finish = (frames: string[]) => {
      if (settled) return;
      settled = true;
      video.pause();
      video.removeAttribute("src");
      video.load();
      resolve(frames);
    };

    const timeout = window.setTimeout(() => finish([]), 15_000);

    video.onerror = () => {
      window.clearTimeout(timeout);
      finish([]);
    };

    video.onloadeddata = async () => {
      try {
        const dur = Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : Math.max(1, trimEndSec);
        const start = Math.max(0, Math.min(dur - 0.1, trimStartSec));
        const end = Math.max(start + 0.1, Math.min(dur - 0.05, trimEndSec));
        const count = Math.max(2, Math.min(6, frameCount));

        const canvas = document.createElement("canvas");
        const targetH = 96;
        const aspect =
          video.videoWidth > 0 && video.videoHeight > 0
            ? video.videoWidth / video.videoHeight
            : 9 / 16;
        canvas.width = Math.max(48, Math.round(targetH * aspect));
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          window.clearTimeout(timeout);
          finish([]);
          return;
        }

        const frames: string[] = [];
        for (let i = 0; i < count; i++) {
          const ratio = count === 1 ? 0.5 : i / (count - 1);
          const ts = Math.max(0, Math.min(dur - 0.05, start + (end - start) * ratio));

          await new Promise<void>((resSeek) => {
            let done = false;
            const onSeeked = () => {
              if (done) return;
              done = true;
              video.removeEventListener("seeked", onSeeked);
              resSeek();
            };
            video.addEventListener("seeked", onSeeked);
            window.setTimeout(() => {
              if (!done) {
                done = true;
                video.removeEventListener("seeked", onSeeked);
                resSeek();
              }
            }, 1200);
            try {
              video.currentTime = ts;
            } catch {
              onSeeked();
            }
          });

          try {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            frames.push(canvas.toDataURL("image/jpeg", 0.55));
          } catch {
            // Skip tainted frame if cross-origin
          }
        }

        window.clearTimeout(timeout);
        finish(frames);
      } catch {
        window.clearTimeout(timeout);
        finish([]);
      }
    };

    video.src = videoUrl;
  });
}

/**
 * Mengekstrak deretan frame thumbnail dari klip video secara lazy & di-cache di memori
 * untuk ditampilkan sebagai filmstrip ala CapCut di blok timeline video.
 */
export function useClipFilmstrip(
  proxyUrl: string,
  trimStartSec: number,
  trimEndSec: number,
  frameCount = 5
): string[] {
  const cacheKey = `${proxyUrl}|${Math.round(trimStartSec * 2)}|${Math.round(trimEndSec * 2)}|${frameCount}`;
  const [frames, setFrames] = useState<string[]>(
    () => filmstripCache.get(cacheKey) || []
  );

  useEffect(() => {
    const cached = filmstripCache.get(cacheKey);
    if (cached) {
      setFrames(cached);
      return;
    }

    let cancelled = false;
    let promise = inflightRequests.get(cacheKey);
    if (!promise) {
      promise = extractVideoFrames(
        proxyUrl,
        trimStartSec,
        trimEndSec,
        frameCount
      ).then((result) => {
        if (result.length > 0) {
          filmstripCache.set(cacheKey, result);
        }
        inflightRequests.delete(cacheKey);
        return result;
      });
      inflightRequests.set(cacheKey, promise);
    }

    void promise.then((result) => {
      if (!cancelled && result.length > 0) {
        setFrames(result);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, proxyUrl, trimStartSec, trimEndSec, frameCount]);

  return frames;
}
