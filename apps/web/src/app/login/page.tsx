"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, Sparkles, CheckCircle2 } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);

    try {
      const supabase = createSupabaseBrowserClient();
      if (mode === "login") {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInErr) throw signInErr;
        router.push("/dashboard");
        router.refresh();
      } else {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName || email.split("@")[0] },
          },
        });
        if (signUpErr) throw signUpErr;
        if (data.session) {
          router.push("/dashboard");
          router.refresh();
        } else {
          setInfo(
            "Akun dibuat! Cek email kamu untuk konfirmasi (atau matikan Confirm Email di Supabase Auth untuk dev lokal)."
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memproses login";
      if (msg.toLowerCase().includes("failed to fetch")) {
        setError(
          "Koneksi ke server autentikasi Supabase terputus (Failed to fetch). Coba matikan ad-blocker/VPN sementara atau ganti jaringan WiFi/seluler."
        );
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F6F7F4] px-4 py-12">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#E5E9E2] bg-white shadow-sm md:grid-cols-12">
        {/* Left Forest Brand Panel */}
        <div className="flex flex-col justify-between bg-[#133827] p-8 text-white md:col-span-5">
          <div>
            <Link href="/" className="inline-block">
              <span className="text-3xl font-extrabold tracking-tight text-[#B9F36B]">
                kivo.
              </span>
            </Link>
            <h2 className="mt-6 text-xl font-bold leading-snug text-white">
              Dari produk jadi cerita.
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#A7C4B5]">
              Ruang kerja pintar untuk UMKM: mulai dari otomatisasi Studio
              Konten berbasis Identitas Brand hingga ekosistem operasional
              toko.
            </p>
          </div>

          <div className="mt-8 space-y-2.5 text-xs text-[#C2D8CC]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#B9F36B]" />
              <span>Ekstrak GSM, Logo, &amp; gaya brand otomatis</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#B9F36B]" />
              <span>Desain Carousel siap edit di akun Canva kamu</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#B9F36B]" />
              <span>Caption &amp; hashtag natural siap posting</span>
            </div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="p-8 sm:p-10 md:col-span-7">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF4EC] px-3 py-1 text-[11px] font-semibold text-[#1D7A4F]">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Kivo Studio Konten</span>
          </div>

          <h1 className="mt-3 text-2xl font-extrabold text-[#14261D]">
            {mode === "login" ? "Masuk ke ruang kerjamu" : "Buat akun Kivo"}
          </h1>
          <p className="mt-1 text-sm text-[#5B6F64]">
            {mode === "login"
              ? "Kelola identitas brand dan buat konten pemasaran otomatis."
              : "Akun lokal otomatis mendapat 9.999 kredit gratis untuk eksperimen."}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === "signup" && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Nama Lengkap / Nama Toko
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Contoh: Fadlan Haris"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none transition focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="kamu@email.com"
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none transition focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none transition focus:border-[#1D7A4F] focus:bg-white"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                {error}
              </div>
            )}
            {info && (
              <div className="rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] p-3 text-xs text-[#165A3A]">
                {info}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D7A4F] py-3 text-sm font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{mode === "login" ? "Masuk ke Kivo" : "Daftar Sekarang"}</span>
            </button>
          </form>

          <div className="mt-6 text-center text-xs text-[#5B6F64]">
            {mode === "login" ? (
              <>
                Belum punya akun?{" "}
                <button
                  onClick={() => setMode("signup")}
                  className="font-semibold text-[#1D7A4F] hover:underline"
                >
                  Daftar gratis
                </button>
              </>
            ) : (
              <>
                Sudah punya akun?{" "}
                <button
                  onClick={() => setMode("login")}
                  className="font-semibold text-[#1D7A4F] hover:underline"
                >
                  Masuk
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
