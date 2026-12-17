import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { bundle } from "@remotion/bundler";
import {
  makeCancelSignal,
  renderMedia,
  selectComposition,
} from "@remotion/renderer";
import { type VideoBlueprint, sanitizeVideoBlueprint } from "@studio/shared";
import { MONOREPO_ROOT } from "../lib/env.js";

let cachedBundleServeUrl: string | null = null;

/**
 * Meng-bundle entry point Remotion (`packages/video-templates/src/entry.ts`) sekali saja
 * per proses worker dan menyimpan hasilnya di cache memory agar render berikutnya instan.
 */
async function getRemotionBundleUrl(): Promise<string> {
  if (cachedBundleServeUrl && fs.existsSync(cachedBundleServeUrl)) {
    return cachedBundleServeUrl;
  }

  // Di produksi (Railway Docker), komposisi sudah di-prebundle saat `docker build`
  // sehingga menghemat ~350-400 MB RAM Webpack saat runtime!
  const prebuiltDir =
    process.env.REMOTION_BUNDLE_DIR ||
    path.join(MONOREPO_ROOT, "remotion-bundle");
  if (
    fs.existsSync(prebuiltDir) &&
    fs.existsSync(path.join(prebuiltDir, "index.html"))
  ) {
    cachedBundleServeUrl = prebuiltDir;
    console.log("[remotion] Menggunakan pre-built bundle (0 MB Webpack RAM):", prebuiltDir);
    return cachedBundleServeUrl;
  }

  const entryPoint = path.join(
    MONOREPO_ROOT,
    "packages",
    "video-templates",
    "src",
    "entry.ts"
  );
  const outDir = path.join(MONOREPO_ROOT, "temp", "remotion-bundle");
  fs.mkdirSync(outDir, { recursive: true });

  console.log("[remotion] Membundle komposisi KivoShortVideo...");
  cachedBundleServeUrl = await bundle({
    entryPoint,
    outDir,
    webpackOverride: (config) => ({
      ...config,
      resolve: {
        ...config.resolve,
        extensionAlias: {
          ".js": [".ts", ".tsx", ".js"],
        },
      },
    }),
  });

  console.log("[remotion] Bundle siap di:", cachedBundleServeUrl);
  return cachedBundleServeUrl;
}

/**
 * Server HTTP lokal sementara dengan dukungan HTTP Range (206 Partial Content) & CORS
 * agar Remotion Chromium membaca klip proxy langsung dari disk D:\ (10x lebih cepat dari R2!).
 */
async function startLocalMediaServer(
  fileMap: Map<string, string>
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || "").split("?")[0].replace(/^\/+/, "");
    const filePath = fileMap.get(reqPath);

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Accept-Ranges", "bytes");

    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const stat = fs.statSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      ext === ".mp4"
        ? "video/mp4"
        : ext === ".mp3"
          ? "audio/mpeg"
          : ext === ".png"
            ? "image/png"
            : ext === ".webp"
              ? "image/webp"
              : ext === ".jpg" || ext === ".jpeg"
                ? "image/jpeg"
                : "application/octet-stream";

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Content-Length": chunkSize,
        "Content-Type": contentType,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Length": stat.size,
        "Content-Type": contentType,
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

/**
 * Merender VideoBlueprint menjadi file MP4 1080x1920 H.264/AAC menggunakan Remotion.
 * Jika `localProxyFiles` disediakan (Map<sourceAssetId, localMp4Path>), klip dibaca langsung
 * dari server loopback lokal sehingga proses render sangat cepat & bebas bottleneck jaringan.
 */
export async function renderVideoWithRemotion(params: {
  blueprint: VideoBlueprint;
  outputPath: string;
  localProxyFiles?: Map<string, string>;
  localOverlayAssets?: Map<string, string>;
  localLogoPath?: string | null;
  localVoiceoverPath?: string | null;
  localCustomBgmPath?: string | null;
  onProgress?: (progress0to1: number) => void;
  shouldCancel?: () => Promise<boolean>;
}): Promise<void> {
  fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });

  const cleanBlueprint = sanitizeVideoBlueprint(params.blueprint);
  let mediaServer: { baseUrl: string; close: () => Promise<void> } | null = null;

  try {
    const fileMap = new Map<string, string>();
    const urlByAssetId = new Map<string, string>();

    // Mount seluruh paket audio bawaan (SFX & BGM bebas royalti) dari packages/video-templates/assets/audio
    const builtinAudioDir = path.join(
      MONOREPO_ROOT,
      "packages",
      "video-templates",
      "assets",
      "audio"
    );
    if (fs.existsSync(builtinAudioDir)) {
      for (const f of fs.readdirSync(builtinAudioDir)) {
        if (f.endsWith(".mp3") || f.endsWith(".wav")) {
          fileMap.set(`assets/${f}`, path.join(builtinAudioDir, f));
        }
      }
    }

    let idx = 1;
    if (params.localProxyFiles) {
      for (const [assetId, localPath] of params.localProxyFiles.entries()) {
        const key = `clip-${idx++}.mp4`;
        fileMap.set(key, localPath);
        urlByAssetId.set(assetId, key);
      }
    }

    let localLogoKey: string | null = null;
    if (params.localLogoPath && fs.existsSync(params.localLogoPath)) {
      const ext = path.extname(params.localLogoPath).toLowerCase() || ".png";
      localLogoKey = `brand-logo${ext}`;
      fileMap.set(localLogoKey, params.localLogoPath);
    }

    let localVoiceoverKey: string | null = null;
    if (params.localVoiceoverPath && fs.existsSync(params.localVoiceoverPath)) {
      localVoiceoverKey = "voiceover.mp3";
      fileMap.set(localVoiceoverKey, params.localVoiceoverPath);
    }

    let localCustomBgmKey: string | null = null;
    if (params.localCustomBgmPath && fs.existsSync(params.localCustomBgmPath)) {
      const ext = path.extname(params.localCustomBgmPath).toLowerCase() || ".mp3";
      localCustomBgmKey = `custom-bgm${ext}`;
      fileMap.set(localCustomBgmKey, params.localCustomBgmPath);
    }

    const overlayUrlById = new Map<string, string>();
    let ovIdx = 1;
    if (params.localOverlayAssets) {
      for (const [assetId, localPath] of params.localOverlayAssets.entries()) {
        if (!fs.existsSync(localPath)) continue;
        const ext = path.extname(localPath).toLowerCase() || ".png";
        const key = `overlay-${ovIdx++}${ext}`;
        fileMap.set(key, localPath);
        overlayUrlById.set(assetId, key);
      }
    }

    mediaServer = await startLocalMediaServer(fileMap);

    const resolvedLogoUrl = localLogoKey
      ? `${mediaServer.baseUrl}/${localLogoKey}`
      : cleanBlueprint.logoUrl &&
          (cleanBlueprint.logoUrl.includes(".r2.dev") ||
            cleanBlueprint.logoUrl.startsWith("/api/media/"))
        ? null
        : cleanBlueprint.logoUrl;

    const resolvedVoiceover = cleanBlueprint.voiceover
      ? {
          ...cleanBlueprint.voiceover,
          audioUrl: localVoiceoverKey
            ? `${mediaServer.baseUrl}/${localVoiceoverKey}`
            : cleanBlueprint.voiceover.audioUrl &&
                (cleanBlueprint.voiceover.audioUrl.includes(".r2.dev") ||
                  cleanBlueprint.voiceover.audioUrl.startsWith("/api/media/"))
              ? null
              : cleanBlueprint.voiceover.audioUrl,
        }
      : undefined;

    const baseAudioMix = cleanBlueprint.audioMix ?? {
      bgmPreset: "lofi_chill" as const,
      bgmCustomUrl: null,
      bgmCustomR2Key: null,
      bgmVolume: 0.24,
      sfxEnabled: true,
      sfxVolume: 0.42,
      audioAssetBaseUrl: "/api/audio",
    };

    const resolvedCustomBgmUrl = localCustomBgmKey
      ? `${mediaServer.baseUrl}/${localCustomBgmKey}`
      : baseAudioMix.bgmCustomUrl &&
          (baseAudioMix.bgmCustomUrl.includes(".r2.dev") ||
            baseAudioMix.bgmCustomUrl.startsWith("/api/media/"))
        ? null
        : baseAudioMix.bgmCustomUrl;

    const renderBlueprint: VideoBlueprint = {
      ...cleanBlueprint,
      logoUrl: resolvedLogoUrl,
      ...(resolvedVoiceover ? { voiceover: resolvedVoiceover } : {}),
      audioMix: {
        ...baseAudioMix,
        bgmCustomUrl: resolvedCustomBgmUrl,
        audioAssetBaseUrl: `${mediaServer.baseUrl}/assets`,
      },
      overlayAssets: (cleanBlueprint.overlayAssets || []).map((ov) => {
        const localKey = overlayUrlById.get(ov.id);
        return localKey
          ? { ...ov, url: `${mediaServer!.baseUrl}/${localKey}` }
          : ov;
      }),
      clips: cleanBlueprint.clips.map((clip) => {
        const localKey = urlByAssetId.get(clip.sourceAssetId);
        return localKey
          ? { ...clip, proxyUrl: `${mediaServer!.baseUrl}/${localKey}` }
          : clip;
      }),
    };

    const serveUrl = await getRemotionBundleUrl();
    const inputProps = { blueprint: renderBlueprint };

    const composition = await selectComposition({
      serveUrl,
      id: "KivoShortVideo",
      inputProps,
      timeoutInMilliseconds: 240_000,
    });

    const renderConcurrency = Math.max(
      1,
      Number(
        process.env.REMOTION_CONCURRENCY ||
          (process.env.NODE_ENV === "production" ? 1 : 2)
      )
    );

    const renderScale =
      cleanBlueprint.exportResolution === "720p" ? 720 / 1080 : 1;

    const { cancelSignal, cancel } = makeCancelSignal();
    let cancelTimer: NodeJS.Timeout | null = null;
    if (params.shouldCancel) {
      cancelTimer = setInterval(async () => {
        try {
          if (await params.shouldCancel!()) {
            console.log("[remotion] Menerima sinyal batal dari user — menghentikan renderMedia...");
            cancel();
          }
        } catch {
          // Abaikan error sementara saat polling status cancel
        }
      }, 2500);
    }

    try {
      await renderMedia({
        composition,
        serveUrl,
        scale: renderScale,
        cancelSignal,
        codec: "h264",
        audioCodec: "aac",
        pixelFormat: "yuv420p",
        x264Preset: "veryfast",
        crf: 23,
        jpegQuality: 85,
        timeoutInMilliseconds: 240_000,
        outputLocation: params.outputPath,
        inputProps,
        overwrite: true,
        concurrency: renderConcurrency,
        onProgress: ({ progress }) => {
          if (params.onProgress) {
            params.onProgress(progress);
          }
        },
      });
    } finally {
      if (cancelTimer) clearInterval(cancelTimer);
    }
  } finally {
    if (mediaServer) {
      await mediaServer.close();
    }
  }
}
