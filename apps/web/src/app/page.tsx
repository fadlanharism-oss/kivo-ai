import Link from "next/link";
import {
  Sparkles,
  Palette,
  Wand2,
  Zap,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
} from "lucide-react";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const checks = [
    {
      label: "Supabase (DB & Auth)",
      ok: Boolean(
        process.env.NEXT_PUBLIC_SUPABASE_URL &&
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      ),
    },
    {
      label: "Cloudflare R2 (Storage)",
      ok: Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID),
    },
    {
      label: "OpenRouter (Gemini AI)",
      ok: Boolean(process.env.OPENROUTER_API_KEY),
    },
    {
      label: "Canva MCP OAuth (Kivo)",
      ok: Boolean(
        process.env.CANVA_CLIENT_ID && process.env.CANVA_CLIENT_SECRET
      ),
    },
  ];

  const allReady = checks.every((c) => c.ok);

  return (
    <div className="min-h-screen bg-[#F6F7F4] text-[#14261D]">
      {/* Minimal Forest Topbar */}
      <header className="border-b border-[#1E4B36] bg-[#133827]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <span className="text-2xl font-extrabold tracking-tight text-[#B9F36B]">
            kivo.
          </span>
          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="rounded-xl px-4 py-2 text-xs font-semibold text-[#CDE0D6] transition hover:bg-[#1E4B36] hover:text-white"
            >
              Masuk
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#B9F36B] px-4 py-2 text-xs font-bold text-[#133827] transition hover:brightness-95"
            >
              <span>Buka Studio</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-16">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#D4E4D3] bg-[#EDF4EC] px-3.5 py-1.5 text-xs font-semibold text-[#1D7A4F]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Kivo Studio Konten • Gemini AI + Canva MCP</span>
        </div>

        <h1 className="mt-5 max-w-3xl text-3xl font-extrabold tracking-tight text-[#14261D] sm:text-5xl sm:leading-[1.15]">
          Dari produk jadi cerita. Buat konten pemasaran siap edit di Canva
          dalam hitungan menit.
        </h1>

        <p className="mt-4 max-w-2xl text-base leading-relaxed text-[#5B6F64]">
          Unggah foto produk mentah dan GSM brand kamu sekali saja — Kivo
          mengkurasi visual, menulis naskah &amp; caption, lalu menciptakan
          desain Carousel baru langsung di akun Canva milikmu dengan Visual QA
          otomatis.
        </p>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <Link
            href="/projects/new"
            className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#16633F]"
          >
            <Sparkles className="h-4 w-4" />
            <span>Buka Studio Konten</span>
          </Link>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-xl border border-[#DCE2D9] bg-white px-6 py-3 text-sm font-semibold text-[#14261D] transition hover:bg-[#F1F4EF]"
          >
            <span>Lihat Dashboard</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-3">
          {[
            {
              icon: Palette,
              title: "Identitas Brand & GSM",
              desc: "Ekstrak palet warna, tipografi, logo PNG, dan acuan visual brand sekali saja agar semua konten tetap konsisten.",
            },
            {
              icon: Wand2,
              title: "Desain Editable di Canva",
              desc: "Terhubung ke akun Canva milikmu sendiri via OAuth resmi — hasil desain bisa langsung kamu poles bebas sebelum tayang.",
            },
            {
              icon: Zap,
              title: "Siap Berkembang ke ERP",
              desc: "Dirancang sebagai fondasi ruang kerja UMKM terpadu: mulai dari Studio Konten, lalu terhubung ke Produk, Pesanan, dan Laporan.",
            },
          ].map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                className="rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)]"
              >
                <div className="mb-3.5 flex h-10 w-10 items-center justify-center rounded-xl bg-[#EDF4EC] text-[#1D7A4F]">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="text-base font-bold text-[#14261D]">
                  {f.title}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[#5B6F64]">
                  {f.desc}
                </p>
              </div>
            );
          })}
        </div>

        {/* Status Koneksi Lokal */}
        <div className="mt-10 rounded-2xl border border-[#E5E9E2] bg-white p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#14261D]">
              Status Koneksi Lokal Kivo (.env)
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                allReady
                  ? "bg-[#EDF4EC] text-[#1D7A4F]"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              {allReady ? "Siap Jalan Penuh" : "Lengkapi .env"}
            </span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {checks.map((c) => (
              <div
                key={c.label}
                className="flex items-center gap-2 rounded-xl border border-[#ECEFE9] bg-[#F9FAF8] px-3 py-2.5 text-xs"
              >
                {c.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1D7A4F]" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                )}
                <span className={c.ok ? "font-medium text-[#14261D]" : "text-[#73857B]"}>
                  {c.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
