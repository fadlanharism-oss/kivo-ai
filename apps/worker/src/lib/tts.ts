import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import type { VideoCaptionItem, VideoTtsVoice } from "@studio/shared";

const execFileAsync = promisify(execFile);

const EDGE_VOICE_MAP: Record<VideoTtsVoice, string> = {
  id_female: "id-ID-GadisNeural",
  id_male: "id-ID-ArdiNeural",
  en_female: "en-US-AvaNeural",
  en_male: "en-US-AndrewNeural",
};

function sanitizeSpokenText(raw: string): string {
  return raw
    .replace(/[*_`~#<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function speedToEdgeRate(speed: number): string {
  const pct = Math.round((Math.min(1.35, Math.max(0.8, speed)) - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

async function probeAudioDurationSec(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      filePath,
    ],
    { maxBuffer: 4 * 1024 * 1024 }
  );
  const data = JSON.parse(stdout || "{}") as {
    format?: { duration?: string };
  };
  const dur = Number(data.format?.duration || 0);
  return Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(3)) : 0;
}

/**
 * Menyintesis 1 kalimat ke file MP3 menggunakan Microsoft Edge Neural TTS ($0 gratis).
 * Memiliki retry 1x otomatis jika WebSocket sementara putus.
 */
export async function synthesizeLineWithEdgeTts(params: {
  text: string;
  voice: VideoTtsVoice;
  speed: number;
  outputPath: string;
}): Promise<number> {
  const cleanText = sanitizeSpokenText(params.text);
  if (!cleanText) return 0;

  const voiceId = EDGE_VOICE_MAP[params.voice] || EDGE_VOICE_MAP.id_female;
  const rate = speedToEdgeRate(params.speed);

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const tts = new MsEdgeTTS();
    try {
      await tts.setMetadata(
        voiceId,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
      );
      const { audioStream } = tts.toStream(cleanText, { rate });
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buf = Buffer.concat(chunks);
      if (buf.length < 128) {
        throw new Error("Audio TTS kosong dari Microsoft Edge");
      }
      fs.writeFileSync(params.outputPath, buf);
      const dur = await probeAudioDurationSec(params.outputPath);
      return dur;
    } catch (err) {
      lastErr = err;
      if (attempt === 1) {
        await new Promise((r) => setTimeout(r, 400));
      }
    } finally {
      try {
        tts.close();
      } catch {
        // abaikan error saat close socket
      }
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error("Gagal menghasilkan audio TTS");
}

export interface SyncedVoiceoverResult {
  voiceoverLocalPath: string;
  syncedCaptions: VideoCaptionItem[];
  totalSpeechEndSec: number;
}

/**
 * Menghasilkan 1 trek audio `voiceover.mp3` yang jernih (44.1kHz stereo, volume konsisten)
 * sekaligus menyinkronkan `startSec` dan `endSec` setiap subtitle agar 100% pas dengan
 * ucapan narator dan tidak terpotong oleh durasi total video.
 */
export async function buildSyncedVoiceoverTrack(params: {
  captions: VideoCaptionItem[];
  totalVideoDurationSec: number;
  ctaDurationSec: number;
  voice: VideoTtsVoice;
  speed: number;
  workDir: string;
}): Promise<SyncedVoiceoverResult | null> {
  const ttsDir = path.join(params.workDir, "tts-lines");
  fs.mkdirSync(ttsDir, { recursive: true });

  const validCaptions = params.captions.filter(
    (c) => sanitizeSpokenText(c.text).length > 0
  );
  if (validCaptions.length === 0) {
    return null;
  }

  // 1. Sintesis setiap kalimat subtitle ke MP3 individual + ukur durasi aslinya dengan FFprobe
  const synthesized: Array<{
    caption: VideoCaptionItem;
    filePath: string;
    rawDurSec: number;
  }> = [];

  for (let i = 0; i < validCaptions.length; i++) {
    const cap = validCaptions[i];
    const linePath = path.join(ttsDir, `line-${i + 1}.mp3`);
    const rawDurSec = await synthesizeLineWithEdgeTts({
      text: cap.text,
      voice: params.voice,
      speed: params.speed,
      outputPath: linePath,
    });
    if (rawDurSec > 0.05) {
      synthesized.push({ caption: cap, filePath: linePath, rawDurSec });
    }
  }

  if (synthesized.length === 0) {
    return null;
  }

  // 2. Hitung penempatan waktu yang presisi agar semua ucapan masuk dalam durasi video
  const startLeadSec = 0.35;
  const tailReserveSec = Math.min(1.0, Math.max(0.35, params.ctaDurationSec * 0.35));
  const maxSpeechEndSec = Math.max(
    startLeadSec + 1.5,
    params.totalVideoDurationSec - tailReserveSec
  );
  const availableWindowSec = Math.max(1.5, maxSpeechEndSec - startLeadSec);

  const gapSec = 0.14;
  const totalRawSpeechSec =
    synthesized.reduce((acc, s) => acc + s.rawDurSec, 0) +
    Math.max(0, synthesized.length - 1) * gapSec;

  // Jika total ucapan sedikit lebih panjang dari durasi video, percepat halus maks 1.25x
  const tempoFactor =
    totalRawSpeechSec > availableWindowSec
      ? Math.min(1.25, Number((totalRawSpeechSec / availableWindowSec).toFixed(3)))
      : 1;

  const placed: Array<{
    caption: VideoCaptionItem;
    filePath: string;
    startSec: number;
    endSec: number;
  }> = [];

  // Hitung sisa durasi bicara dari indeks i sampai akhir agar kita tahu ruang bernapas yang aman
  const adjustedDurs = synthesized.map((s) => s.rawDurSec / tempoFactor);
  let cursorSec = startLeadSec;

  for (let i = 0; i < synthesized.length; i++) {
    const item = synthesized[i];
    const dur = adjustedDurs[i];
    const remainingAfter = adjustedDurs
      .slice(i + 1)
      .reduce((acc, d) => acc + d + gapSec, 0);

    const latestSafeStart = Math.max(
      cursorSec,
      maxSpeechEndSec - dur - remainingAfter
    );

    // Dekatkan ke jadwal AI jika masih ada ruang bernapas, namun jangan buat jeda sunyi > 1.0 detik
    const preferredStart = Math.max(
      cursorSec,
      Math.min(item.caption.startSec, cursorSec + 0.9)
    );
    const startSec = Number(Math.min(preferredStart, latestSafeStart).toFixed(2));
    const endSec = Number(
      Math.min(params.totalVideoDurationSec - 0.1, startSec + dur).toFixed(2)
    );

    placed.push({
      caption: item.caption,
      filePath: item.filePath,
      startSec,
      endSec: Math.max(startSec + 0.35, endSec),
    });

    cursorSec = endSec + gapSec;
  }

  // 3. Gabungkan semua kalimat menjadi 1 trek stereo 44.1kHz `voiceover.mp3` menggunakan FFmpeg
  const voiceoverLocalPath = path.join(params.workDir, "voiceover.mp3");
  const ffmpegInputs: string[] = [];
  const filterParts: string[] = [];
  const mixInputs: string[] = [];

  for (let i = 0; i < placed.length; i++) {
    const p = placed[i];
    ffmpegInputs.push("-i", p.filePath);
    const delayMs = Math.max(0, Math.round(p.startSec * 1000));
    const tempoFilter = tempoFactor > 1.01 ? `,atempo=${tempoFactor}` : "";
    filterParts.push(
      `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${tempoFilter},adelay=${delayMs}|${delayMs}[a${i}]`
    );
    mixInputs.push(`[a${i}]`);
  }

  const totalDurStr = params.totalVideoDurationSec.toFixed(2);
  const mixChain =
    placed.length === 1
      ? `${mixInputs[0]}apad=whole_dur=${totalDurStr},atrim=0:${totalDurStr},alimiter=limit=0.95[vout]`
      : `${mixInputs.join("")}amix=inputs=${placed.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${totalDurStr},atrim=0:${totalDurStr},alimiter=limit=0.95[vout]`;

  filterParts.push(mixChain);

  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      ...ffmpegInputs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[vout]",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      "-ar",
      "44100",
      "-ac",
      "2",
      voiceoverLocalPath,
    ],
    { maxBuffer: 20 * 1024 * 1024 }
  );

  const syncedCaptions: VideoCaptionItem[] = placed.map((p) => ({
    ...p.caption,
    startSec: p.startSec,
    endSec: p.endSec,
  }));

  const totalSpeechEndSec = placed[placed.length - 1]?.endSec ?? 0;

  return {
    voiceoverLocalPath,
    syncedCaptions,
    totalSpeechEndSec,
  };
}
