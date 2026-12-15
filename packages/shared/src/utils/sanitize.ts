import { OPENROUTER_MODEL_PRICING_PER_M } from "../schemas/jobs.js";

/**
 * Escape karakter HTML berbahaya untuk mencegah XSS/HTML injection di renderer Playwright.
 */
export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Sanitasi HTML buatan AI Art Director sebelum dirender di Playwright:
 * memblokir script, iframe, object/embed, foreignObject, javascript: URI, dan event handler inline (on*).
 */
export function sanitizeAiSlideHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<(iframe|object|embed|applet|meta|base|form)[^>]*>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "blocked:")
    .replace(/expression\s*\(/gi, "blocked(");
}

/**
 * Bersihkan nama file agar aman dipakai sebagai object key di Cloudflare R2.
 */
export function sanitizeFilename(name: string): string {
  const base = name.replace(/[/\\]/g, "").trim();
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_+/g, "_");
  return safe.slice(0, 100) || "asset";
}

/**
 * Ekstrak Canva Design ID (diawali 'D', misal DAG.../DAH...) dari URL desain Canva,
 * atau simpan shortlink `canva.com/d/...` agar di-resolve oleh worker Canva MCP.
 */
export function extractCanvaDesignId(input: string): string | null {
  const trimmed = input.trim();
  if (/^D[a-zA-Z0-9_-]{8,16}$/.test(trimmed)) return trimmed;
  const designMatch = trimmed.match(/canva\.com\/design\/(D[a-zA-Z0-9_-]{8,16})/i);
  if (designMatch && designMatch[1]) return designMatch[1];
  const shortMatch = trimmed.match(/https?:\/\/(?:www\.)?canva\.com\/d\/[a-zA-Z0-9_-]+/i);
  if (shortMatch && shortMatch[0]) return shortMatch[0];
  return null;
}

/**
 * Hitung estimasi biaya USD berdasarkan jumlah token & tabel harga fallback.
 */
export function estimateTokenCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number {
  const rate = OPENROUTER_MODEL_PRICING_PER_M[modelId] ?? {
    input: 0.25,
    output: 0.95,
  };
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * rate.input +
    (Math.max(0, outputTokens) / 1_000_000) * rate.output;
  return Number(cost.toFixed(8));
}
