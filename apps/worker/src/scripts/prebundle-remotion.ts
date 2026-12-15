import fs from "node:fs";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { MONOREPO_ROOT } from "../lib/env.js";

/**
 * Menjalankan Webpack bundling Remotion pada saat `docker build`
 * sehingga container produksi (Railway) memakai 0 MB RAM untuk Webpack saat runtime!
 */
async function main() {
  const entryPoint = path.join(
    MONOREPO_ROOT,
    "packages",
    "video-templates",
    "src",
    "entry.ts"
  );
  const outDir =
    process.env.REMOTION_BUNDLE_DIR ||
    path.join(MONOREPO_ROOT, "remotion-bundle");

  fs.mkdirSync(outDir, { recursive: true });
  console.log("[prebundle] Membundle komposisi KivoShortVideo ke:", outDir);

  const serveUrl = await bundle({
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

  console.log("[prebundle] ✅ Bundle Remotion siap di:", serveUrl);
}

main().catch((err) => {
  console.error("[prebundle] ❌ Gagal membundle Remotion:", err);
  process.exit(1);
});
