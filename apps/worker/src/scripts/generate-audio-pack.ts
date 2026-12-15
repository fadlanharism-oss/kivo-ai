import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { MONOREPO_ROOT } from "../lib/env.js";

const execFileAsync = promisify(execFile);
const SR = 44100;

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function writeStereoWav(
  filePath: string,
  left: Float32Array,
  right: Float32Array
) {
  const numSamples = left.length;
  const dataBytes = numSamples * 4; // 16-bit stereo
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-0.98, Math.min(0.98, left[i]));
    const r = Math.max(-0.98, Math.min(0.98, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }
  fs.writeFileSync(filePath, buf);
}

async function encodeMasteredMp3(
  wavPath: string,
  mp3Path: string,
  audioFilter: string
) {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-i",
      wavPath,
      "-af",
      audioFilter,
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      "-ar",
      "44100",
      "-ac",
      "2",
      mp3Path,
    ],
    { maxBuffer: 10 * 1024 * 1024 }
  );
  fs.rmSync(wavPath, { force: true });
}

// Deterministic PRNG for warm noise / hi-hats
function makeRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

// Soft Rhodes electric piano voice (FM bell attack + warm fundamental body)
function addRhodesNote(
  L: Float32Array,
  R: Float32Array,
  startSec: number,
  durSec: number,
  midi: number,
  vel: number,
  pan = 0
) {
  const f = midiToHz(midi);
  const startIdx = Math.floor(startSec * SR);
  const len = Math.floor((durSec + 0.35) * SR);
  const panL = Math.cos(((pan + 1) * Math.PI) / 4);
  const panR = Math.sin(((pan + 1) * Math.PI) / 4);

  for (let n = 0; n < len; n++) {
    const idx = startIdx + n;
    if (idx < 0 || idx >= L.length) continue;
    const t = n / SR;
    const attack = Math.min(1, t / 0.012);
    const decay = Math.exp(-t * 2.1);
    const rel = t > durSec ? Math.exp(-(t - durSec) * 9) : 1;
    const env = attack * decay * rel * vel;

    const tine = Math.sin(2 * Math.PI * f * 4 * t) * Math.exp(-t * 14) * 0.18;
    const body =
      Math.sin(2 * Math.PI * f * t + tine) +
      0.22 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t * 4.5);
    const sample = body * env;
    L[idx] += sample * panL;
    R[idx] += sample * panR;
  }
}

// Plucked acoustic / synth voice
function addPluckNote(
  L: Float32Array,
  R: Float32Array,
  startSec: number,
  durSec: number,
  midi: number,
  vel: number,
  pan = 0,
  brightness = 0.45
) {
  const f = midiToHz(midi);
  const startIdx = Math.floor(startSec * SR);
  const len = Math.floor((durSec + 0.25) * SR);
  const panL = Math.cos(((pan + 1) * Math.PI) / 4);
  const panR = Math.sin(((pan + 1) * Math.PI) / 4);

  for (let n = 0; n < len; n++) {
    const idx = startIdx + n;
    if (idx < 0 || idx >= L.length) continue;
    const t = n / SR;
    const attack = Math.min(1, t / 0.005);
    const decay = Math.exp(-t * 4.2);
    const env = attack * decay * vel;

    const h2 = Math.sin(2 * Math.PI * f * 2 * t) * brightness * Math.exp(-t * 7);
    const h3 = Math.sin(2 * Math.PI * f * 3 * t) * (brightness * 0.45) * Math.exp(-t * 11);
    const sample = (Math.sin(2 * Math.PI * f * t) + h2 + h3) * env;
    L[idx] += sample * panL;
    R[idx] += sample * panR;
  }
}

// Warm sub-bass note
function addBassNote(
  L: Float32Array,
  R: Float32Array,
  startSec: number,
  durSec: number,
  midi: number,
  vel: number
) {
  const f = midiToHz(midi);
  const startIdx = Math.floor(startSec * SR);
  const len = Math.floor((durSec + 0.08) * SR);
  for (let n = 0; n < len; n++) {
    const idx = startIdx + n;
    if (idx < 0 || idx >= L.length) continue;
    const t = n / SR;
    const attack = Math.min(1, t / 0.015);
    const rel = t > durSec ? Math.exp(-(t - durSec) * 18) : 1;
    const env = attack * Math.exp(-t * 1.1) * rel * vel;
    const s = (Math.sin(2 * Math.PI * f * t) + 0.28 * Math.sin(2 * Math.PI * f * 2 * t)) * env;
    L[idx] += s;
    R[idx] += s;
  }
}

function addKick(L: Float32Array, R: Float32Array, startSec: number, vel: number) {
  const startIdx = Math.floor(startSec * SR);
  const len = Math.floor(0.22 * SR);
  let phase = 0;
  for (let n = 0; n < len; n++) {
    const idx = startIdx + n;
    if (idx < 0 || idx >= L.length) continue;
    const t = n / SR;
    const freq = 48 + 110 * Math.exp(-t * 36);
    phase += (2 * Math.PI * freq) / SR;
    const env = Math.exp(-t * 14) * vel;
    const s = Math.sin(phase) * env;
    L[idx] += s;
    R[idx] += s;
  }
}

function addSnareOrClap(
  L: Float32Array,
  R: Float32Array,
  startSec: number,
  vel: number,
  rng: () => number
) {
  const startIdx = Math.floor(startSec * SR);
  const len = Math.floor(0.16 * SR);
  let lp = 0;
  for (let n = 0; n < len; n++) {
    const idx = startIdx + n;
    if (idx < 0 || idx >= L.length) continue;
    const t = n / SR;
    const noise = rng();
    lp = lp * 0.55 + noise * 0.45;
    const hp = noise - lp * 0.4;
    const body = Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t * 28) * 0.35;
    const env = Math.exp(-t * 20) * vel;
    const s = (hp * 0.7 + body) * env;
    L[idx] += s * 0.95;
    R[idx] += s * 1.05;
  }
}

function addHiHat(
  L: Float32Array,
  R: Float32Array,
  startSec: number,
  vel: number,
  rng: () => number,
  pan = 0.25
) {
  const startIdx = Math.floor(startSec * SR);
  const len = Math.floor(0.055 * SR);
  let prev = 0;
  const panL = Math.cos(((pan + 1) * Math.PI) / 4);
  const panR = Math.sin(((pan + 1) * Math.PI) / 4);
  for (let n = 0; n < len; n++) {
    const idx = startIdx + n;
    if (idx < 0 || idx >= L.length) continue;
    const t = n / SR;
    const raw = rng();
    const hp = raw - prev;
    prev = raw * 0.85;
    const s = hp * Math.exp(-t * 68) * vel;
    L[idx] += s * panL;
    R[idx] += s * panR;
  }
}

// 1. SFX: Whoosh (0.36s smooth air sweep)
async function buildWhoosh(outDir: string) {
  const dur = 0.36;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const rng = makeRng(101);

  // Simple 1-pole resonant bandpass sweep
  let y1L = 0, y2L = 0;
  let y1R = 0, y2R = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const env = Math.sin(Math.PI * u) ** 1.45;
    const cutoff = 280 + 2600 * Math.sin(Math.PI * u) ** 1.8;
    const alpha = Math.min(0.65, (2 * Math.PI * cutoff) / SR);

    const nL = rng();
    const nR = rng() * 0.7 + nL * 0.3;

    y1L += alpha * (nL - y1L);
    y2L += (alpha * 0.35) * (y1L - y2L);
    const bpL = y1L - y2L;

    y1R += alpha * (nR - y1R);
    y2R += (alpha * 0.35) * (y1R - y2R);
    const bpR = y1R - y2R;

    const sub = Math.sin(2 * Math.PI * (70 + 60 * u) * (i / SR)) * env * 0.14;
    L[i] = (bpL * 1.45 + sub) * env * 0.85;
    R[i] = (bpR * 1.45 + sub) * env * 0.85;
  }

  const wav = path.join(outDir, "_tmp_whoosh.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "sfx-whoosh.mp3"),
    "highpass=f=90,lowpass=f=7500,alimiter=limit=0.9"
  );
}

// 2. SFX: Pop (0.14s crisp UI/Hook pop)
async function buildPop(outDir: string) {
  const dur = 0.14;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const freq = 190 + 440 * Math.exp(-t * 48);
    phase += (2 * Math.PI * freq) / SR;
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 30);
    const s = Math.sin(phase) * env * 0.78;
    L[i] = s;
    R[i] = s;
  }
  const wav = path.join(outDir, "_tmp_pop.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "sfx-pop.mp3"),
    "highpass=f=120,alimiter=limit=0.9"
  );
}

// 3. SFX: CTA Chime (0.70s warm modern bell chord)
async function buildChime(outDir: string) {
  const dur = 0.72;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  // C5, E5, G5, D6 arpeggiated fast shimmer
  addRhodesNote(L, R, 0.0, 0.55, 72, 0.28, -0.35);
  addRhodesNote(L, R, 0.04, 0.55, 76, 0.25, 0.25);
  addRhodesNote(L, R, 0.08, 0.52, 79, 0.24, -0.15);
  addRhodesNote(L, R, 0.12, 0.50, 86, 0.22, 0.35);

  const wav = path.join(outDir, "_tmp_chime.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "sfx-chime.mp3"),
    "aecho=0.8:0.75:35:0.25,alimiter=limit=0.9"
  );
}

// 4. BGM: Lo-Fi Chill (84 BPM, 8 bars = 22.86s seamless loop)
async function buildBgmLofiChill(outDir: string) {
  const bpm = 84;
  const beat = 60 / bpm;
  const totalBeats = 32; // 8 bars
  const dur = totalBeats * beat;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const rng = makeRng(202);

  // Fmaj7 -> Em7 -> Dm9 -> Cmaj7 (2x)
  const chords = [
    { bass: 41, notes: [57, 60, 64, 69] },
    { bass: 40, notes: [55, 59, 62, 67] },
    { bass: 38, notes: [53, 57, 60, 64] },
    { bass: 36, notes: [52, 55, 59, 64] },
  ];

  for (let bar = 0; bar < 8; bar++) {
    const ch = chords[bar % 4];
    const barStart = bar * 4 * beat;
    ch.notes.forEach((m, idx) => {
      addRhodesNote(
        L,
        R,
        barStart + idx * 0.025,
        3.6 * beat,
        m,
        0.13,
        (idx - 1.5) * 0.28
      );
    });
    // Second gentle stab on beat 2.5
    if (bar % 2 === 1) {
      ch.notes.slice(1).forEach((m, idx) => {
        addRhodesNote(L, R, barStart + 2.5 * beat, 1.2 * beat, m, 0.08, (idx - 1) * 0.25);
      });
    }
    addBassNote(L, R, barStart, 1.8 * beat, ch.bass, 0.22);
    addBassNote(L, R, barStart + 2.5 * beat, 1.3 * beat, ch.bass, 0.17);

    // Laid-back lo-fi drums
    addKick(L, R, barStart, 0.34);
    addKick(L, R, barStart + 2.5 * beat, 0.26);
    addSnareOrClap(L, R, barStart + 1 * beat, 0.16, rng);
    addSnareOrClap(L, R, barStart + 3 * beat, 0.17, rng);
    for (let step = 0; step < 8; step++) {
      const swing = step % 2 === 1 ? 0.025 : 0;
      addHiHat(L, R, barStart + step * 0.5 * beat + swing, step % 2 === 0 ? 0.075 : 0.045, rng, 0.25);
    }
  }

  const wav = path.join(outDir, "_tmp_lofi.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "bgm-lofi-chill.mp3"),
    "lowpass=f=6800,aecho=0.8:0.8:45:0.18,alimiter=limit=0.92"
  );
}

// 5. BGM: Upbeat Pop Groove (112 BPM, 8 bars = 17.14s)
async function buildBgmUpbeatPop(outDir: string) {
  const bpm = 112;
  const beat = 60 / bpm;
  const dur = 32 * beat;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const rng = makeRng(303);

  // C -> G -> Am -> F
  const chords = [
    { bass: 48, notes: [60, 64, 67, 72] },
    { bass: 43, notes: [59, 62, 67, 71] },
    { bass: 45, notes: [60, 64, 69, 72] },
    { bass: 41, notes: [57, 60, 65, 69] },
  ];

  for (let bar = 0; bar < 8; bar++) {
    const ch = chords[bar % 4];
    const barStart = bar * 4 * beat;
    // Bouncy chord stabs on 0, 1.5, 3
    for (const off of [0, 1.5, 3]) {
      ch.notes.forEach((m, idx) => {
        addRhodesNote(L, R, barStart + off * beat, 0.85 * beat, m, 0.11, (idx - 1.5) * 0.3);
      });
    }
    // Bright top melody pluck
    const mel = [ch.notes[3], ch.notes[2], ch.notes[1], ch.notes[2]];
    mel.forEach((m, idx) => {
      addPluckNote(L, R, barStart + (idx + 0.5) * beat, 0.45 * beat, m + 12, 0.08, idx % 2 ? 0.3 : -0.3, 0.55);
    });
    // Bass
    addBassNote(L, R, barStart, 0.9 * beat, ch.bass - 12, 0.24);
    addBassNote(L, R, barStart + 1.5 * beat, 0.9 * beat, ch.bass - 12, 0.2);
    addBassNote(L, R, barStart + 2.5 * beat, 0.7 * beat, ch.bass - 12, 0.2);

    // Pop groove
    addKick(L, R, barStart, 0.38);
    addKick(L, R, barStart + 1.5 * beat, 0.26);
    addKick(L, R, barStart + 2 * beat, 0.34);
    addSnareOrClap(L, R, barStart + 1 * beat, 0.2, rng);
    addSnareOrClap(L, R, barStart + 3 * beat, 0.21, rng);
    for (let step = 0; step < 8; step++) {
      addHiHat(L, R, barStart + step * 0.5 * beat, step % 2 === 0 ? 0.08 : 0.05, rng, -0.2);
    }
  }

  const wav = path.join(outDir, "_tmp_pop.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "bgm-upbeat-pop.mp3"),
    "lowpass=f=9000,aecho=0.85:0.8:28:0.14,alimiter=limit=0.92"
  );
}

// 6. BGM: Energetic TikTok Beat (124 BPM, 8 bars = 15.48s)
async function buildBgmEnergetic(outDir: string) {
  const bpm = 124;
  const beat = 60 / bpm;
  const dur = 32 * beat;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const rng = makeRng(404);

  // Am -> F -> C -> G
  const chords = [
    { bass: 45, notes: [57, 60, 64, 69] },
    { bass: 41, notes: [57, 60, 65, 69] },
    { bass: 48, notes: [60, 64, 67, 72] },
    { bass: 43, notes: [59, 62, 67, 71] },
  ];

  for (let bar = 0; bar < 8; bar++) {
    const ch = chords[bar % 4];
    const barStart = bar * 4 * beat;
    // Four-on-the-floor punchy kick + offbeat hats
    for (let b = 0; b < 4; b++) {
      addKick(L, R, barStart + b * beat, 0.42);
      addHiHat(L, R, barStart + (b + 0.5) * beat, 0.11, rng, b % 2 ? 0.35 : -0.35);
      addBassNote(L, R, barStart + (b + 0.5) * beat, 0.42 * beat, ch.bass - 12, 0.24);
    }
    addSnareOrClap(L, R, barStart + 1 * beat, 0.22, rng);
    addSnareOrClap(L, R, barStart + 3 * beat, 0.23, rng);

    // Pluck arpeggio 8th notes
    for (let step = 0; step < 8; step++) {
      const note = ch.notes[step % ch.notes.length];
      addPluckNote(
        L,
        R,
        barStart + step * 0.5 * beat,
        0.38 * beat,
        note + (step >= 4 ? 12 : 0),
        0.1,
        ((step % 4) - 1.5) * 0.25,
        0.65
      );
    }
  }

  const wav = path.join(outDir, "_tmp_energetic.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "bgm-energetic-tiktok.mp3"),
    "lowpass=f=10000,aecho=0.85:0.75:24:0.15,alimiter=limit=0.92"
  );
}

// 7. BGM: Warm Acoustic Story (94 BPM, 8 bars = 20.43s)
async function buildBgmWarmAcoustic(outDir: string) {
  const bpm = 94;
  const beat = 60 / bpm;
  const dur = 32 * beat;
  const len = Math.floor(dur * SR);
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const rng = makeRng(505);

  // G -> D -> Em7 -> Cadd9
  const chords = [
    { bass: 43, notes: [55, 59, 62, 67, 71] },
    { bass: 38, notes: [54, 57, 62, 66, 69] },
    { bass: 40, notes: [55, 59, 62, 64, 67] },
    { bass: 36, notes: [55, 60, 62, 64, 67] },
  ];

  for (let bar = 0; bar < 8; bar++) {
    const ch = chords[bar % 4];
    const barStart = bar * 4 * beat;
    // Gentle fingerpicked pattern
    const pat = [0, 1, 2, 3, 4, 3, 2, 1];
    for (let step = 0; step < 8; step++) {
      const m = ch.notes[pat[step]];
      addPluckNote(
        L,
        R,
        barStart + step * 0.5 * beat,
        1.1 * beat,
        m,
        0.11,
        (pat[step] - 2) * 0.2,
        0.35
      );
    }
    // Warm soft pad underneath
    ch.notes.slice(0, 3).forEach((m, idx) => {
      addRhodesNote(L, R, barStart, 3.8 * beat, m, 0.06, (idx - 1) * 0.35);
    });
    addBassNote(L, R, barStart, 3.5 * beat, ch.bass, 0.18);
    addKick(L, R, barStart, 0.24);
    addKick(L, R, barStart + 2 * beat, 0.2);
    for (let step = 0; step < 8; step++) {
      addHiHat(L, R, barStart + step * 0.5 * beat, 0.038, rng, step % 2 ? 0.2 : -0.2);
    }
  }

  const wav = path.join(outDir, "_tmp_acoustic.wav");
  writeStereoWav(wav, L, R);
  await encodeMasteredMp3(
    wav,
    path.join(outDir, "bgm-warm-acoustic.mp3"),
    "lowpass=f=7600,aecho=0.8:0.8:50:0.2,alimiter=limit=0.92"
  );
}

async function main() {
  const outDir = path.join(
    MONOREPO_ROOT,
    "packages",
    "video-templates",
    "assets",
    "audio"
  );
  fs.mkdirSync(outDir, { recursive: true });

  console.log("🎵 Membuat paket audio bebas royalti Kivo di:", outDir);
  await buildWhoosh(outDir);
  await buildPop(outDir);
  await buildChime(outDir);
  await buildBgmLofiChill(outDir);
  await buildBgmUpbeatPop(outDir);
  await buildBgmEnergetic(outDir);
  await buildBgmWarmAcoustic(outDir);

  const files = fs.readdirSync(outDir).sort();
  for (const f of files) {
    const stat = fs.statSync(path.join(outDir, f));
    console.log(`   ✅ ${f} (${(stat.size / 1024).toFixed(1)} KB)`);
  }
}

main().catch((err) => {
  console.error("❌ Gagal generate audio pack:", err);
  process.exit(1);
});
