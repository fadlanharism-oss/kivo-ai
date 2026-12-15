import React, { useState } from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  Sequence,
  Series,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import { flip } from "@remotion/transitions/flip";
import {
  DEFAULT_VIDEO_AUDIO_MIX,
  DEFAULT_VIDEO_LAYOUT_POSITIONS,
  VIDEO_BGM_CATALOG,
  type VideoBlueprint,
  type VideoCaptionItem,
  type VideoClipSegment,
  type VideoOverlayPosition,
  type VideoTransitionStyle,
  computeEffectiveTransitionFrames,
  computeVideoTotalFrames,
  sanitizeVideoBlueprint,
} from "@studio/shared";

export interface KivoShortVideoProps {
  blueprint: VideoBlueprint;
}

const SafeBrandLogo: React.FC<{
  logoUrl: string | null | undefined;
  style: React.CSSProperties;
  fallback: React.ReactNode;
}> = ({ logoUrl, style, fallback }) => {
  const [failed, setFailed] = useState(false);
  if (!logoUrl || failed) return <>{fallback}</>;
  return (
    <Img
      src={logoUrl}
      style={style}
      onError={() => setFailed(true)}
    />
  );
};

function renderHighlightedText(
  text: string,
  highlightWord: string | undefined,
  accentColor: string,
  isDarkText: boolean
): React.ReactNode {
  const cleanHighlight = (highlightWord || "").trim();
  if (!cleanHighlight) return text;

  const escaped = cleanHighlight.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  return parts.map((part, idx) => {
    const matched = part.toLowerCase() === cleanHighlight.toLowerCase();
    if (!matched) return <React.Fragment key={idx}>{part}</React.Fragment>;
    return (
      <span
        key={idx}
        style={{
          color: isDarkText ? "#FFFFFF" : accentColor,
          backgroundColor: isDarkText ? accentColor : "transparent",
          padding: isDarkText ? "2px 12px" : 0,
          borderRadius: isDarkText ? 10 : 0,
        }}
      >
        {part}
      </span>
    );
  });
}

const ClipLayer: React.FC<{
  clip: VideoClipSegment;
  durationInFrames: number;
  fps: number;
  accentColor: string;
  primaryColor: string;
  voiceoverActive: boolean;
  bgOriginalVolume: number;
}> = ({
  clip,
  durationInFrames,
  fps,
  accentColor,
  primaryColor,
  voiceoverActive,
  bgOriginalVolume,
}) => {
  const frame = useCurrentFrame();

  const scale =
    clip.zoomEffect === "slow_zoom_in"
      ? interpolate(frame, [0, Math.max(1, durationInFrames)], [1, 1.07], {
          extrapolateRight: "clamp",
        })
      : clip.zoomEffect === "slow_zoom_out"
        ? interpolate(frame, [0, Math.max(1, durationInFrames)], [1.07, 1], {
            extrapolateRight: "clamp",
          })
        : 1;

  const badgeSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 180 },
  });

  const startFrom = Math.max(0, Math.round(clip.trimStartSec * fps));
  const endAt = Math.max(startFrom + 15, Math.round(clip.trimEndSec * fps));

  return (
    <AbsoluteFill style={{ backgroundColor: "#0B1612", overflow: "hidden" }}>
      <OffthreadVideo
        src={clip.proxyUrl}
        startFrom={startFrom}
        endAt={endAt}
        muted={clip.muted}
        volume={
          clip.muted
            ? 0
            : voiceoverActive
              ? Math.min(clip.volume, bgOriginalVolume)
              : clip.volume
        }
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: `scale(${scale})`,
        }}
      />

      {/* Cinematic top & bottom scrims for crisp readability on bright footage */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(180deg, rgba(10,20,16,0.52) 0%, rgba(10,20,16,0.0) 24%, rgba(10,20,16,0.0) 56%, rgba(10,20,16,0.72) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Optional step/context badge (safe top-right) */}
      {clip.overlayBadge ? (
        <div
          style={{
            position: "absolute",
            top: 112,
            right: 54,
            transform: `translateY(${interpolate(badgeSpring, [0, 1], [-18, 0])}px) scale(${interpolate(badgeSpring, [0, 1], [0.88, 1])})`,
            opacity: badgeSpring,
            backgroundColor: accentColor,
            color: "#FFFFFF",
            fontSize: 28,
            fontWeight: 800,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            padding: "10px 22px",
            borderRadius: 999,
            boxShadow: "0 10px 26px rgba(0,0,0,0.28)",
            border: `2px solid ${primaryColor}`,
          }}
        >
          {clip.overlayBadge}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

const HookOverlay: React.FC<{
  eyebrow?: string;
  headline: string;
  subheadline?: string;
  durationInFrames: number;
  primaryColor: string;
  accentColor: string;
  secondaryColor: string;
  headingFont: string;
  position: VideoOverlayPosition;
}> = ({
  eyebrow,
  headline,
  subheadline,
  durationInFrames,
  primaryColor,
  accentColor,
  secondaryColor,
  headingFont,
  position,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 170 },
  });

  const fadeOut = interpolate(
    frame,
    [Math.max(1, durationInFrames - 12), durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: `${position.xPct}%`,
          top: `${position.yPct}%`,
          width: "86%",
          maxWidth: 920,
          opacity: enter * fadeOut,
          transform: `translate(-50%, -50%) translateY(${interpolate(enter, [0, 1], [44, 0])}px) scale(${interpolate(enter, [0, 1], [0.94, 1])})`,
          backgroundColor: `${secondaryColor}E6`,
          borderRadius: 34,
          padding: "36px 40px",
          border: `3px solid ${primaryColor}`,
          boxShadow: "0 24px 60px rgba(0,0,0,0.38)",
        }}
      >
        {eyebrow ? (
          <div
            style={{
              display: "inline-block",
              backgroundColor: accentColor,
              color: "#FFFFFF",
              fontSize: 26,
              fontWeight: 800,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              padding: "8px 20px",
              borderRadius: 999,
              marginBottom: 18,
            }}
          >
            {eyebrow}
          </div>
        ) : null}

        <div
          style={{
            fontFamily: headingFont,
            fontSize: 64,
            fontWeight: 900,
            lineHeight: 1.12,
            color: "#FFFFFF",
            letterSpacing: "-0.02em",
          }}
        >
          {headline}
        </div>

        {subheadline ? (
          <div
            style={{
              marginTop: 16,
              fontSize: 32,
              fontWeight: 500,
              lineHeight: 1.35,
              color: "rgba(255,255,255,0.88)",
            }}
          >
            {subheadline}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

const SubtitleOverlay: React.FC<{
  caption: VideoCaptionItem;
  styleMode: VideoBlueprint["subtitleStyle"];
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  headingFont: string;
  position: VideoOverlayPosition;
}> = ({
  caption,
  styleMode,
  primaryColor,
  secondaryColor,
  accentColor,
  headingFont,
  position,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 260 },
  });

  const baseWrapper: React.CSSProperties = {
    position: "absolute",
    left: `${position.xPct}%`,
    top: `${position.yPct}%`,
    transform: "translate(-50%, -50%)",
    width: "86%",
    display: "flex",
    justifyContent: "center",
    pointerEvents: "none",
  };

  if (styleMode === "kinetic_pop") {
    return (
      <div style={baseWrapper}>
        <div
          style={{
            transform: `scale(${interpolate(pop, [0, 1], [0.85, 1])})`,
            opacity: pop,
            fontFamily: headingFont,
            fontSize: 56,
            fontWeight: 900,
            lineHeight: 1.18,
            textAlign: "center",
            color: "#FFFFFF",
            textTransform: "uppercase",
            textShadow:
              "0 6px 24px rgba(0,0,0,0.85), 0 2px 6px rgba(0,0,0,0.95)",
            WebkitTextStroke: "2px rgba(10,16,24,0.85)",
          }}
        >
          {renderHighlightedText(
            caption.text,
            caption.highlightWord,
            accentColor,
            false
          )}
        </div>
      </div>
    );
  }

  if (styleMode === "minimal_editorial") {
    return (
      <div style={baseWrapper}>
        <div
          style={{
            transform: `translateY(${interpolate(pop, [0, 1], [16, 0])}px)`,
            opacity: pop,
            backgroundColor: "rgba(255,255,255,0.94)",
            borderLeft: `8px solid ${primaryColor}`,
            borderRadius: 20,
            padding: "20px 30px",
            boxShadow: "0 16px 40px rgba(0,0,0,0.28)",
            fontSize: 40,
            fontWeight: 800,
            lineHeight: 1.28,
            color: "#111C18",
            textAlign: "left",
          }}
        >
          {renderHighlightedText(
            caption.text,
            caption.highlightWord,
            accentColor,
            true
          )}
        </div>
      </div>
    );
  }

  // Default: bold_pill
  return (
    <div style={baseWrapper}>
      <div
        style={{
          transform: `scale(${interpolate(pop, [0, 1], [0.9, 1])})`,
          opacity: pop,
          backgroundColor: `${secondaryColor}E0`,
          border: `2px solid ${primaryColor}99`,
          borderRadius: 26,
          padding: "20px 34px",
          boxShadow: "0 18px 44px rgba(0,0,0,0.42)",
          fontFamily: headingFont,
          fontSize: 44,
          fontWeight: 800,
          lineHeight: 1.26,
          color: "#FFFFFF",
          textAlign: "center",
        }}
      >
        {renderHighlightedText(
          caption.text,
          caption.highlightWord,
          accentColor,
          false
        )}
      </div>
    </div>
  );
};

const CtaEndOverlay: React.FC<{
  headline?: string;
  buttonLabel: string;
  brandName: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  secondaryColor: string;
  headingFont: string;
  position: VideoOverlayPosition;
}> = ({
  headline,
  buttonLabel,
  brandName,
  logoUrl,
  primaryColor,
  accentColor,
  secondaryColor,
  headingFont,
  position,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 160 },
  });

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: `${position.xPct}%`,
          top: `${position.yPct}%`,
          width: "84%",
          maxWidth: 880,
          opacity: enter,
          transform: `translate(-50%, -50%) translateY(${interpolate(enter, [0, 1], [50, 0])}px)`,
          backgroundColor: `${secondaryColor}F0`,
          border: `3px solid ${primaryColor}`,
          borderRadius: 34,
          padding: "36px 40px",
          textAlign: "center",
          boxShadow: "0 24px 64px rgba(0,0,0,0.48)",
        }}
      >
        <SafeBrandLogo
          logoUrl={logoUrl}
          style={{
            height: 58,
            objectFit: "contain",
            margin: "0 auto 16px auto",
          }}
          fallback={
            <div
              style={{
                fontSize: 26,
                fontWeight: 800,
                color: accentColor,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                marginBottom: 12,
              }}
            >
              {brandName}
            </div>
          }
        />

        {headline ? (
          <div
            style={{
              fontFamily: headingFont,
              fontSize: 48,
              fontWeight: 900,
              lineHeight: 1.18,
              color: "#FFFFFF",
              marginBottom: 24,
            }}
          >
            {headline}
          </div>
        ) : null}

        <div
          style={{
            display: "inline-block",
            backgroundColor: accentColor,
            color: "#FFFFFF",
            fontSize: 34,
            fontWeight: 800,
            padding: "18px 42px",
            borderRadius: 999,
            boxShadow: "0 12px 30px rgba(0,0,0,0.3)",
          }}
        >
          {buttonLabel} →
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const KivoShortVideo: React.FC<KivoShortVideoProps> = ({
  blueprint: rawBlueprint,
}) => {
  const blueprint = sanitizeVideoBlueprint(rawBlueprint);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const totalFrames = computeVideoTotalFrames(blueprint);

  const pal = blueprint.designTokens.palette;
  const rawHeadingFont =
    blueprint.designTokens.typography.headingFont || "Plus Jakarta Sans";
  const rawBodyFont =
    blueprint.designTokens.typography.bodyFont || "Plus Jakarta Sans";

  const headingFont = `"${rawHeadingFont}", "Segoe UI", system-ui, -apple-system, sans-serif`;
  const bodyFont = `"${rawBodyFont}", "Segoe UI", system-ui, -apple-system, sans-serif`;

  const uniqueFonts = Array.from(new Set([rawHeadingFont, rawBodyFont]))
    .filter(Boolean)
    .map((f) => `family=${encodeURIComponent(f)}:wght@500;700;800;900`)
    .join("&");
  const googleFontsCss = uniqueFonts
    ? `@import url('https://fonts.googleapis.com/css2?${uniqueFonts}&display=swap');`
    : "";

  const hookFrames = Math.min(
    Math.round(blueprint.hookOverlay.durationSec * fps),
    Math.max(45, Math.round(totalFrames * 0.5))
  );
  const ctaFrames = Math.min(
    Math.round(blueprint.ctaOverlay.durationSec * fps),
    Math.max(45, Math.round(totalFrames * 0.45))
  );
  const ctaStartFrame = Math.max(0, totalFrames - ctaFrames);

  const progressPct = Math.min(100, Math.max(0, (frame / Math.max(1, totalFrames - 1)) * 100));

  const voiceoverActive = Boolean(
    blueprint.voiceover?.enabled && blueprint.voiceover?.audioUrl
  );
  const bgOriginalVolume = blueprint.voiceover?.bgOriginalVolume ?? 0.1;

  const audioMix = blueprint.audioMix ?? DEFAULT_VIDEO_AUDIO_MIX;
  const audioBase = (audioMix.audioAssetBaseUrl || "/api/audio").replace(
    /\/$/,
    ""
  );

  // Resolve BGM audio URL (preset lokal atau musik kustom upload user)
  const presetInfo = VIDEO_BGM_CATALOG.find(
    (item) => item.id === audioMix.bgmPreset
  );
  const bgmUrl =
    audioMix.bgmPreset === "none"
      ? null
      : audioMix.bgmPreset === "custom"
        ? audioMix.bgmCustomUrl || null
        : presetInfo
          ? `${audioBase}/${presetInfo.fileName}`
          : null;

  const transitionStyle: VideoTransitionStyle =
    blueprint.transitionStyle ?? "auto_mix";
  const transitionFrames = computeEffectiveTransitionFrames(blueprint);

  // Hitung durasi tiap klip & titik frame transisi (untuk penempatan SFX Whoosh yang presisi)
  const clipFrameList = blueprint.clips.map((clip) =>
    Math.max(15, Math.round((clip.trimEndSec - clip.trimStartSec) * fps))
  );

  const cutFrames: number[] = [];
  let accFrame = 0;
  for (let i = 0; i < clipFrameList.length - 1; i++) {
    accFrame += clipFrameList[i] - transitionFrames;
    // Letakkan awal SFX whoosh sedikit sebelum tengah transisi agar terasa pas
    cutFrames.push(Math.max(0, accFrame - Math.round(transitionFrames * 0.25)));
  }

  // Pilih presentasi transisi sesuai mode
  const getTransitionPresentation = (idx: number) => {
    const mode =
      transitionStyle === "auto_mix"
        ? (["slide", "fade", "wipe", "slide"] as const)[idx % 4]
        : transitionStyle;
    switch (mode) {
      case "slide":
        return slide({
          direction: idx % 2 === 0 ? "from-right" : "from-bottom",
        });
      case "wipe":
        return wipe({ direction: "from-left" });
      case "flip":
        return flip({ direction: "from-right" });
      case "fade":
      default:
        return fade();
    }
  };

  // Hitung interval frame di mana narator bicara (untuk smart auto-ducking BGM)
  const speechFrameWindows = voiceoverActive
    ? blueprint.captions.map((c) => ({
        start: Math.max(0, Math.round(c.startSec * fps) - 4),
        end: Math.min(totalFrames, Math.round(c.endSec * fps) + 4),
      }))
    : [];

  const sfxEnabled = Boolean(audioMix.sfxEnabled);
  const sfxVol = Math.max(0, Math.min(1, audioMix.sfxVolume ?? 0.42));
  const bgmBaseVol = Math.max(0, Math.min(1, audioMix.bgmVolume ?? 0.24));

  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#0B1612",
        fontFamily: bodyFont,
      }}
    >
      {googleFontsCss ? <style>{googleFontsCss}</style> : null}

      {/* 0A. Background Music (Loop + Smooth Fade-in/out + Auto-Ducking saat TTS bicara) */}
      {bgmUrl && bgmBaseVol > 0 ? (
        <Audio
          src={bgmUrl}
          loop
          volume={(f) => {
            const fadeIn = interpolate(f, [0, Math.round(fps * 0.6)], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const fadeOut = interpolate(
              f,
              [Math.max(0, totalFrames - Math.round(fps * 1.2)), totalFrames],
              [1, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            );
            const isSpeaking = speechFrameWindows.some(
              (w) => f >= w.start && f <= w.end
            );
            const duckMultiplier = isSpeaking ? 0.55 : 1;
            return bgmBaseVol * fadeIn * fadeOut * duckMultiplier;
          }}
        />
      ) : null}

      {/* 0B. AI Voiceover (Edge Neural TTS) Track */}
      {voiceoverActive && blueprint.voiceover?.audioUrl ? (
        <Audio
          src={blueprint.voiceover.audioUrl}
          volume={blueprint.voiceover.volume ?? 1}
        />
      ) : null}

      {/* 0C. Sound Effects (Hook Pop, Transition Whooshes, CTA Chime) */}
      {sfxEnabled && sfxVol > 0 ? (
        <>
          <Sequence from={2} durationInFrames={Math.round(fps * 0.4)}>
            <Audio
              src={`${audioBase}/sfx-pop.mp3`}
              volume={sfxVol * 0.78}
            />
          </Sequence>
          {cutFrames.map((cutFrame, i) => (
            <Sequence
              key={`sfx-cut-${i}`}
              from={cutFrame}
              durationInFrames={Math.round(fps * 0.6)}
            >
              <Audio
                src={`${audioBase}/sfx-whoosh.mp3`}
                volume={sfxVol * 0.92}
              />
            </Sequence>
          ))}
          {ctaStartFrame > 15 ? (
            <Sequence
              from={ctaStartFrame}
              durationInFrames={Math.round(fps * 1.0)}
            >
              <Audio
                src={`${audioBase}/sfx-chime.mp3`}
                volume={sfxVol * 0.76}
              />
            </Sequence>
          ) : null}
        </>
      ) : null}

      {/* 1. Sequenced Video Clips with Official @remotion/transitions */}
      {transitionFrames > 0 && blueprint.clips.length > 1 ? (
        <TransitionSeries>
          {blueprint.clips.map((clip, idx) => {
            const clipFrames = clipFrameList[idx];
            return (
              <React.Fragment key={clip.id}>
                <TransitionSeries.Sequence durationInFrames={clipFrames}>
                  <ClipLayer
                    clip={clip}
                    durationInFrames={clipFrames}
                    fps={fps}
                    accentColor={pal.accent}
                    primaryColor={pal.primary}
                    voiceoverActive={voiceoverActive}
                    bgOriginalVolume={bgOriginalVolume}
                  />
                </TransitionSeries.Sequence>
                {idx < blueprint.clips.length - 1 ? (
                  <TransitionSeries.Transition
                    presentation={getTransitionPresentation(idx) as never}
                    timing={linearTiming({
                      durationInFrames: transitionFrames,
                    })}
                  />
                ) : null}
              </React.Fragment>
            );
          })}
        </TransitionSeries>
      ) : (
        <Series>
          {blueprint.clips.map((clip, idx) => {
            const clipFrames = clipFrameList[idx];
            return (
              <Series.Sequence key={clip.id} durationInFrames={clipFrames}>
                <ClipLayer
                  clip={clip}
                  durationInFrames={clipFrames}
                  fps={fps}
                  accentColor={pal.accent}
                  primaryColor={pal.primary}
                  voiceoverActive={voiceoverActive}
                  bgOriginalVolume={bgOriginalVolume}
                />
              </Series.Sequence>
            );
          })}
        </Series>
      )}

      {/* 2. Top Progress Bar (GSM Accent) */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 10,
          backgroundColor: "rgba(255,255,255,0.18)",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${progressPct}%`,
            backgroundColor: pal.accent,
          }}
        />
      </div>

      {/* 3. Brand Logo Watermark (Top-Left Safe Zone) */}
      <div
        style={{
          position: "absolute",
          top: 106,
          left: 54,
          display: "flex",
          alignItems: "center",
          gap: 14,
          backgroundColor: "rgba(255,255,255,0.92)",
          padding: "10px 22px",
          borderRadius: 999,
          boxShadow: "0 10px 28px rgba(0,0,0,0.22)",
        }}
      >
        <SafeBrandLogo
          logoUrl={blueprint.logoUrl}
          style={{ height: 42, maxWidth: 210, objectFit: "contain" }}
          fallback={
            <>
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: 999,
                  backgroundColor: pal.primary,
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  fontFamily: headingFont,
                  fontSize: 28,
                  fontWeight: 800,
                  color: "#111C18",
                  letterSpacing: "-0.01em",
                }}
              >
                {blueprint.brandName}
              </span>
            </>
          }
        />
      </div>

      {/* 3B. User-Added Overlay Assets / Stickers */}
      {(blueprint.overlayAssets || []).map((asset) => {
        const startFrame = Math.max(0, Math.round(asset.startSec * fps));
        const endFrame = Math.min(totalFrames, Math.round(asset.endSec * fps));
        const durFrames = endFrame - startFrame;
        if (durFrames < 3 || !asset.url) return null;
        return (
          <Sequence
            key={asset.id}
            from={startFrame}
            durationInFrames={durFrames}
          >
            <AbsoluteFill style={{ pointerEvents: "none" }}>
              <Img
                src={asset.url}
                style={{
                  position: "absolute",
                  left: `${asset.xPct}%`,
                  top: `${asset.yPct}%`,
                  width: `${asset.widthPct}%`,
                  transform: "translate(-50%, -50%)",
                  opacity: asset.opacity ?? 1,
                  objectFit: "contain",
                  borderRadius: 18,
                  filter: "drop-shadow(0 12px 28px rgba(0,0,0,0.35))",
                }}
              />
            </AbsoluteFill>
          </Sequence>
        );
      })}

      {/* 4. Opening Hook Overlay */}
      <Sequence from={0} durationInFrames={hookFrames}>
        <HookOverlay
          eyebrow={blueprint.hookOverlay.eyebrow}
          headline={blueprint.hookOverlay.headline}
          subheadline={blueprint.hookOverlay.subheadline}
          durationInFrames={hookFrames}
          primaryColor={pal.primary}
          accentColor={pal.accent}
          secondaryColor={pal.secondary}
          headingFont={headingFont}
          position={
            blueprint.layoutPositions?.hook ??
            DEFAULT_VIDEO_LAYOUT_POSITIONS.hook
          }
        />
      </Sequence>

      {/* 5. Timed Animated Subtitles (hidden during CTA end card so zero collision!) */}
      {blueprint.captions.map((cap) => {
        const startFrame = Math.max(0, Math.round(cap.startSec * fps));
        const rawEndFrame = Math.min(
          ctaStartFrame,
          Math.round(cap.endSec * fps)
        );
        const durFrames = rawEndFrame - startFrame;
        if (durFrames < 6) return null;

        return (
          <Sequence key={cap.id} from={startFrame} durationInFrames={durFrames}>
            <SubtitleOverlay
              caption={cap}
              styleMode={blueprint.subtitleStyle}
              primaryColor={pal.primary}
              secondaryColor={pal.secondary}
              accentColor={pal.accent}
              headingFont={headingFont}
              position={
                blueprint.layoutPositions?.subtitle ??
                DEFAULT_VIDEO_LAYOUT_POSITIONS.subtitle
              }
            />
          </Sequence>
        );
      })}

      {/* 6. Closing CTA End-Card */}
      <Sequence from={ctaStartFrame} durationInFrames={ctaFrames}>
        <CtaEndOverlay
          headline={blueprint.ctaOverlay.headline}
          buttonLabel={blueprint.ctaOverlay.buttonLabel}
          brandName={blueprint.brandName}
          logoUrl={blueprint.logoUrl ?? null}
          primaryColor={pal.primary}
          accentColor={pal.accent}
          secondaryColor={pal.secondary}
          headingFont={headingFont}
          position={
            blueprint.layoutPositions?.cta ?? DEFAULT_VIDEO_LAYOUT_POSITIONS.cta
          }
        />
      </Sequence>
    </AbsoluteFill>
  );
};
