import { z } from "zod";

export const APPROVED_GOOGLE_FONTS = [
  "Plus Jakarta Sans",
  "Inter",
  "Poppins",
  "Montserrat",
  "Playfair Display",
  "DM Sans",
  "Space Grotesk",
  "Outfit",
  "Sora",
  "Lora",
  "Merriweather",
  "Bricolage Grotesque",
  "Bebas Neue",
  "Syne",
  "Oswald",
] as const;

export const VISUAL_STYLES = [
  "minimal_clean",
  "bold_editorial",
  "warm_organic",
  "modern_tech",
  "playful_pop",
] as const;

export const CORNER_RADII = ["sharp", "rounded", "pill"] as const;

export const PHOTO_TREATMENTS = [
  "natural_color",
  "monochrome_bw",
  "duotone_brand",
  "high_contrast_editorial",
  "warm_film",
] as const;

export const LOGO_PLACEMENTS = [
  "top_center",
  "top_left",
  "bottom_left",
  "bottom_center",
] as const;

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Warna harus format HEX 6 digit, misal #1E293B");

export const BrandDesignTokensSchema = z.object({
  palette: z.object({
    primary: hexColor,
    secondary: hexColor,
    accent: hexColor,
    background: hexColor,
    surface: hexColor,
    textPrimary: hexColor,
    textMuted: hexColor,
  }),
  typography: z.object({
    headingFont: z.string().min(2).max(60),
    bodyFont: z.string().min(2).max(60),
    headingWeight: z.number().int().min(400).max(900).default(800),
  }),
  visualStyle: z.enum(VISUAL_STYLES).default("bold_editorial"),
  cornerRadius: z.enum(CORNER_RADII).default("rounded"),
  toneOfVoice: z.string().min(3).max(300),
  ctaStyle: z.string().min(3).max(200),
  // Art Direction DNA tambahan (punya default agar 100% kompatibel dengan Brand Kit lama di DB)
  photoTreatment: z.enum(PHOTO_TREATMENTS).default("natural_color"),
  logoPlacement: z.enum(LOGO_PLACEMENTS).default("top_center"),
  useEmojis: z.boolean().default(false),
  graphicMotifs: z
    .string()
    .max(300)
    .default(
      "Garis aksen bersih, bentuk geometris halus sesuai karakter brand, nomor slide minimalis"
    ),
  layoutGrammar: z
    .string()
    .max(600)
    .default(
      "Komposisi editorial modern dengan hierarki tipografi kuat, ruang bernapas lega, dan variasi layout antar slide (color-block cover, split editorial, kolase multi-foto, serta penutup berpusat)."
    ),
});

export type BrandDesignTokens = z.infer<typeof BrandDesignTokensSchema>;

export const BrandKitAutoGenerateInputSchema = z.object({
  name: z.string().min(2, "Nama brand minimal 2 karakter").max(80),
  businessDescription: z
    .string()
    .min(10, "Jelaskan bisnis/produk minimal 10 karakter")
    .max(1000),
  targetAudience: z.string().max(300).optional(),
  preferredVibe: z.string().max(200).optional(),
});

export type BrandKitAutoGenerateInput = z.infer<
  typeof BrandKitAutoGenerateInputSchema
>;

export const DEFAULT_BRAND_TOKENS: BrandDesignTokens = {
  palette: {
    primary: "#0F172A",
    secondary: "#1E293B",
    accent: "#F97316",
    background: "#F8FAFC",
    surface: "#FFFFFF",
    textPrimary: "#0F172A",
    textMuted: "#475569",
  },
  typography: {
    headingFont: "Plus Jakarta Sans",
    bodyFont: "Inter",
    headingWeight: 800,
  },
  visualStyle: "bold_editorial",
  cornerRadius: "rounded",
  toneOfVoice: "Santai, meyakinkan, akrab, dan to-the-point ala kreator Indonesia",
  ctaStyle: "Simpan postingan ini & komen kalau mau dibahas lebih dalam!",
  photoTreatment: "natural_color",
  logoPlacement: "top_center",
  useEmojis: false,
  graphicMotifs: "Garis editorial tegas, aksen geometris modern, nomor slide minimalis",
  layoutGrammar:
    "Editorial modern dengan hierarki tipografi kuat, variasi blok warna dan foto full-bleed, bersih tanpa ornamen berlebihan.",
};
