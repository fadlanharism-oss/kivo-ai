import path from "node:path";
import dotenv from "dotenv";
import type { NextConfig } from "next";

// Muat 1 file .env terpusat dari root monorepo (D:\auto-content-studio\.env)
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const nextConfig: NextConfig = {
  transpilePackages: ["@studio/shared", "@studio/video-templates"],
  images: {
    unoptimized: true,
  },
  outputFileTracingIncludes: {
    "/api/audio/[file]": ["./public/audio/*.mp3"],
  },
};

export default nextConfig;
