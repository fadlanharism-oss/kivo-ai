import React from "react";
import { Composition } from "remotion";
import {
  DEFAULT_BRAND_TOKENS,
  DEFAULT_VIDEO_AUDIO_MIX,
  DEFAULT_VIDEO_VOICEOVER,
  type VideoBlueprint,
  computeVideoTotalFrames,
} from "@studio/shared";
import { KivoShortVideo, type KivoShortVideoProps } from "./KivoShortVideo";

const DEFAULT_VIDEO_BLUEPRINT: VideoBlueprint = {
  version: 1,
  conceptTitle: "Kivo Short Video Preview",
  brandName: "Kivo",
  logoUrl: null,
  fps: 30,
  width: 1080,
  height: 1920,
  subtitleStyle: "bold_pill",
  transitionStyle: "auto_mix",
  transitionDurationSec: 0.35,
  designTokens: DEFAULT_BRAND_TOKENS,
  hookOverlay: {
    eyebrow: "STUDIO KIVO",
    headline: "Dari Produk Jadi Cerita",
    subheadline: "Otomatisasi Video Reels & TikTok",
    durationSec: 3,
  },
  ctaOverlay: {
    headline: "Mulai Buat Kontenmu",
    buttonLabel: "Coba Sekarang",
    durationSec: 2.5,
  },
  clips: [
    {
      id: "placeholder-1",
      sourceAssetId: "placeholder",
      proxyUrl: "",
      clipRole: "b_roll",
      trimStartSec: 0,
      trimEndSec: 6,
      muted: true,
      volume: 1,
      zoomEffect: "slow_zoom_in",
      overlayBadge: "",
    },
  ],
  captions: [],
  voiceover: DEFAULT_VIDEO_VOICEOVER,
  audioMix: DEFAULT_VIDEO_AUDIO_MIX,
  caption: "Kivo Video Engine",
  hashtags: ["#kivo"],
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="KivoShortVideo"
      component={KivoShortVideo as unknown as React.ComponentType<Record<string, unknown>>}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={180}
      defaultProps={{ blueprint: DEFAULT_VIDEO_BLUEPRINT }}
      calculateMetadata={({ props }) => {
        const bp = (props as unknown as KivoShortVideoProps).blueprint;
        return {
          fps: bp?.fps || 30,
          width: bp?.width || 1080,
          height: bp?.height || 1920,
          durationInFrames: bp ? computeVideoTotalFrames(bp) : 180,
        };
      }}
    />
  );
};
