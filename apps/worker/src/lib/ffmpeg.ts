import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface VideoProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
}

export interface SpeechInterval {
  startSec: number;
  endSec: number;
}

function parseFrameRate(raw?: string): number {
  if (!raw) return 30;
  const parts = raw.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && Number.isFinite(num / den)) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

/**
 * Membaca metadata teknis video menggunakan ffprobe (tanpa shell injection).
 */
export async function probeVideo(filePath: string): Promise<VideoProbeInfo> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const data = JSON.parse(stdout || "{}") as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const streams = data.streams || [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  if (!videoStream) {
    throw new Error(`File video tidak memiliki stream visual: ${path.basename(filePath)}`);
  }

  const audioStream = streams.find((s) => s.codec_type === "audio");
  const rawDuration =
    Number(data.format?.duration || videoStream.duration || 0);

  if (!Number.isFinite(rawDuration) || rawDuration < 0.2) {
    throw new Error(
      `Durasi video terlalu pendek atau rusak (${rawDuration}s): ${path.basename(filePath)}`
    );
  }

  return {
    durationSec: Number(rawDuration.toFixed(2)),
    width: Number(videoStream.width || 1080),
    height: Number(videoStream.height || 1920),
    fps: parseFrameRate(videoStream.avg_frame_rate || videoStream.r_frame_rate),
    hasAudio: Boolean(audioStream),
    codec: videoStream.codec_name || "unknown",
  };
}

/**
 * Mendeteksi bagian bersuara (non-silent) pada klip video menggunakan FFmpeg silencedetect.
 * Mengembalikan interval aktif dengan padding napas alami 0.12 detik agar suara tidak terpotong kasar.
 */
export async function detectNonSilentSegments(
  filePath: string,
  durationSec: number,
  hasAudio: boolean
): Promise<SpeechInterval[]> {
  if (!hasAudio || durationSec < 0.5) return [];

  try {
    const { stderr } = await execFileAsync(
      "ffmpeg",
      [
        "-hide_banner",
        "-i",
        filePath,
        "-af",
        "silencedetect=noise=-32dB:d=0.45",
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 10 * 1024 * 1024 }
    );

    const silences: Array<{ start: number; end: number }> = [];
    let currentStart: number | null = null;

    for (const line of stderr.split(/\r?\n/)) {
      const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
      if (startMatch) {
        currentStart = Number(startMatch[1]);
      }
      const endMatch = line.match(/silence_end:\s*([0-9.]+)/);
      if (endMatch) {
        const endVal = Number(endMatch[1]);
        silences.push({
          start: currentStart ?? 0,
          end: endVal,
        });
        currentStart = null;
      }
    }

    if (currentStart !== null) {
      silences.push({ start: currentStart, end: durationSec });
    }

    if (silences.length === 0) {
      return [{ startSec: 0, endSec: durationSec }];
    }

    const active: SpeechInterval[] = [];
    let cursor = 0;
    const pad = 0.12;

    for (const s of silences) {
      const segStart = Math.max(0, cursor - (cursor > 0 ? pad : 0));
      const segEnd = Math.min(durationSec, s.start + pad);
      if (segEnd - segStart >= 0.35) {
        active.push({
          startSec: Number(segStart.toFixed(2)),
          endSec: Number(segEnd.toFixed(2)),
        });
      }
      cursor = Math.max(cursor, s.end);
    }

    if (durationSec - cursor >= 0.35) {
      active.push({
        startSec: Number(Math.max(0, cursor - pad).toFixed(2)),
        endSec: Number(durationSec.toFixed(2)),
      });
    }

    return active;
  } catch {
    return [];
  }
}

/**
 * Mengonversi video mentah HP/kamera (4K/HEVC/MOV/VFR/16:9) menjadi proxy MP4 standar
 * 1080x1920 30fps CFR H.264 + AAC +faststart agar Remotion & Browser Player 100% stabil dan cepat.
 */
export async function transcodeToRemotionProxy(params: {
  inputPath: string;
  outputPath: string;
  hasAudio: boolean;
  maxDurationSec?: number;
}): Promise<void> {
  fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });

  const vf =
    "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,format=yuv420p";

  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
  args.push("-i", params.inputPath);

  if (!params.hasAudio) {
    args.push(
      "-f",
      "lavfi",
      "-i",
      "anullsrc=channel_layout=stereo:sample_rate=44100"
    );
  }

  if (params.maxDurationSec && params.maxDurationSec > 0) {
    args.push("-t", String(params.maxDurationSec));
  }

  args.push(
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "24",
    "-pix_fmt",
    "yuv420p",
    "-g",
    "15",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "44100",
    "-ac",
    "2",
    "-movflags",
    "+faststart"
  );

  if (!params.hasAudio) {
    args.push("-map", "0:v:0", "-map", "1:a:0", "-shortest");
  }

  args.push(params.outputPath);

  await execFileAsync("ffmpeg", args, {
    maxBuffer: 20 * 1024 * 1024,
  });
}

/**
 * Mengekstrak maksimal N keyframes (JPEG 640px) merata sepanjang klip untuk analisis Gemini Vision.
 */
export async function extractKeyframes(params: {
  inputPath: string;
  outputDir: string;
  durationSec: number;
  maxFrames?: number;
}): Promise<Array<{ timestampSec: number; filePath: string }>> {
  fs.mkdirSync(params.outputDir, { recursive: true });
  const count = Math.max(
    1,
    Math.min(params.maxFrames ?? 4, Math.ceil(params.durationSec / 2.5))
  );

  const results: Array<{ timestampSec: number; filePath: string }> = [];

  for (let i = 0; i < count; i++) {
    const ratio = count === 1 ? 0.35 : (i + 0.5) / count;
    const ts = Number(
      Math.min(Math.max(0.1, params.durationSec * ratio), Math.max(0.1, params.durationSec - 0.15)).toFixed(2)
    );
    const outFile = path.join(params.outputDir, `kf-${i + 1}.jpg`);

    try {
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-ss",
          String(ts),
          "-i",
          params.inputPath,
          "-frames:v",
          "1",
          "-vf",
          "scale=640:-2",
          "-q:v",
          "4",
          outFile,
        ],
        { maxBuffer: 10 * 1024 * 1024 }
      );
      if (fs.existsSync(outFile) && fs.statSync(outFile).size > 0) {
        results.push({ timestampSec: ts, filePath: outFile });
      }
    } catch {
      // Lanjut ke frame berikutnya jika 1 timestamp gagal
    }
  }

  return results;
}

/**
 * Mengekstrak track audio mono 16kHz MP3 super-ringkas untuk transkripsi multimodal Gemini.
 */
export async function extractAudioForAsr(params: {
  inputPath: string;
  outputPath: string;
  maxDurationSec?: number;
}): Promise<boolean> {
  fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-t",
        String(params.maxDurationSec ?? 60),
        "-i",
        params.inputPath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        "32k",
        params.outputPath,
      ],
      { maxBuffer: 10 * 1024 * 1024 }
    );
    return (
      fs.existsSync(params.outputPath) &&
      fs.statSync(params.outputPath).size > 512
    );
  } catch {
    return false;
  }
}

/**
 * Mengekstrak 1 frame thumbnail vertikal dari video final hasil render Remotion.
 */
export async function extractThumbnailFrame(params: {
  inputPath: string;
  outputPath: string;
  timestampSec?: number;
}): Promise<boolean> {
  fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        String(params.timestampSec ?? 0.8),
        "-i",
        params.inputPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=540:-2",
        "-q:v",
        "3",
        params.outputPath,
      ],
      { maxBuffer: 10 * 1024 * 1024 }
    );
    return (
      fs.existsSync(params.outputPath) &&
      fs.statSync(params.outputPath).size > 0
    );
  } catch {
    return false;
  }
}
