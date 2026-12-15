import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Sparkles,
  Palette,
  Layers,
  Coins,
  Cpu,
  ArrowUpRight,
  Link2,
  CheckCircle2,
  AlertTriangle,
  ChevronRight,
  Film,
  Plus,
  Image as ImageIcon,
} from "lucide-react";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { AppShell } from "@/components/AppShell";
import { CanvaDisconnectButton } from "@/components/CanvaDisconnectButton";
import { toSameOriginMediaUrl } from "@/lib/r2";

export const dynamic = "force-dynamic";

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  ready: {
    label: "Siap ditinjau",
    cls: "bg-[#EDF4EC] text-[#1D7A4F] border-[#D4E4D3]",
  },
  queued: {
    label: "Antrean",
    cls: "bg-amber-50 text-amber-700 border-amber-200",
  },
  analyzing: {
    label: "Analisis AI",
    cls: "bg-sky-50 text-sky-700 border-sky-200",
  },
  rendering: {
    label: "Merender Canva",
    cls: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  failed: {
    label: "Perlu cek",
    cls: "bg-red-50 text-red-700 border-red-200",
  },
  draft: {
    label: "Draft",
    cls: "bg-[#F2F4F0] text-[#5B6F64] border-[#E2E6DF]",
  },
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ canva?: string; canva_error?: string }>;
}) {
  if (!isSupabaseConfigured()) {
    redirect("/");
  }

  const sp = await searchParams;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const [profileRes, projectsRes, kitsRes, usageRes, canvaRes] =
    await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).single(),
      supabase
        .from("projects")
        .select(
          "id, title, type, status, canva_edit_url, canva_thumbnail_url, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("brand_kits")
        .select("id, name, status")
        .order("created_at", { ascending: false }),
      supabase
        .from("usage_logs")
        .select("input_tokens, output_tokens, estimated_cost_usd")
        .limit(500),
      supabase
        .from("canva_connections")
        .select("display_name, expires_at")
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);

  const profile = profileRes.data;
  const projects = (projectsRes.data || []).map((p) => ({
    ...p,
    canva_thumbnail_url: p.canva_thumbnail_url
      ? toSameOriginMediaUrl(p.canva_thumbnail_url)
      : null,
  }));
  const kits = kitsRes.data || [];
  const brandKitCount = kits.length;
  const primaryBrandName = kits[0]?.name || profile?.full_name || "KIVO";
  const usageRows = usageRes.data || [];
  const canvaConn = canvaRes.data;

  const totalTokens = usageRows.reduce(
    (sum, r) =>
      sum + Number(r.input_tokens || 0) + Number(r.output_tokens || 0),
    0
  );
  const totalCostUsd = usageRows.reduce(
    (sum, r) => sum + Number(r.estimated_cost_usd || 0),
    0
  );
  const usdToIdr = Number(process.env.NEXT_PUBLIC_USD_TO_IDR || 16500);
  const totalCostIdr = Math.round(totalCostUsd * usdToIdr);

  const readyProjects = projects.filter((p) => p.status === "ready");
  const latestReady = readyProjects[0] || null;
  const firstName =
    (profile?.full_name || user.email?.split("@")[0] || "Fadlan").split(" ")[0];

  return (
    <AppShell
      pageTitle="Dashboard"
      email={user.email}
      fullName={profile?.full_name}
      creditBalance={profile?.credit_balance ?? 0}
      primaryBrandName={primaryBrandName}
    >
      {/* Alerts */}
      {sp.canva === "connected" && (
        <div className="mb-5 flex items-center gap-2.5 rounded-2xl border border-[#CBE0CA] bg-[#EDF4EC] p-4 text-sm text-[#165A3A]">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[#1D7A4F]" />
          <span>
            Akun Canva berhasil terhubung ke Kivo! Sekarang setiap generate
            carousel otomatis membuat desain baru yang editable di akun Canva
            kamu.
          </span>
        </div>
      )}
      {sp.canva_error && (
        <div className="mb-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Gagal menghubungkan Canva: <strong>{sp.canva_error}</strong>. Pastikan{" "}
          <code>CANVA_CLIENT_ID</code> &amp; <code>CANVA_CLIENT_SECRET</code>{" "}
          di <code>.env</code> sesuai akun Canva yang sedang login.
        </div>
      )}

      {/* Greeting Row (Mockup #1) */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-[#14261D]">
            Halo, {firstName} 👋
          </h1>
          <p className="mt-1 text-sm text-[#5B6F64]">
            Ini kabar studio kontenmu hari ini. Yuk, mulai dari yang paling
            penting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/brand-kits"
            className="inline-flex items-center gap-2 rounded-xl border border-[#DCE2D9] bg-white px-4 py-2.5 text-xs font-semibold text-[#14261D] transition hover:bg-[#F1F4EF]"
          >
            <Palette className="h-4 w-4 text-[#1D7A4F]" />
            <span>Identitas brand</span>
          </Link>
          <Link
            href="/projects/new"
            className="inline-flex items-center gap-2 rounded-xl bg-[#1D7A4F] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#16633F]"
          >
            <Plus className="h-4 w-4" />
            <span>Buat konten baru</span>
          </Link>
        </div>
      </div>

      {/* 4 KPI Cards (Mockup #1) */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6F64]">
            <span>Saldo kredit AI</span>
            <Coins className="h-4 w-4 text-[#1D7A4F]" />
          </div>
          <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-[#14261D]">
            {(profile?.credit_balance ?? 0).toLocaleString("id-ID")}
          </div>
          <p className="mt-1 text-xs text-[#6B7F74]">
            1 Carousel = 1 kredit • Variasi = 0
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6F64]">
            <span>Total proyek konten</span>
            <Layers className="h-4 w-4 text-[#1D7A4F]" />
          </div>
          <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-[#14261D]">
            {projects.length}
          </div>
          <p className="mt-1 text-xs font-medium text-[#1D7A4F]">
            {readyProjects.length} konten siap ditinjau
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6F64]">
            <span>Identitas brand</span>
            <Palette className="h-4 w-4 text-[#1D7A4F]" />
          </div>
          <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-[#14261D]">
            {brandKitCount}
          </div>
          <p className="mt-1 truncate text-xs text-[#6B7F74]">
            {brandKitCount > 0
              ? `Aktif: ${primaryBrandName}`
              : "Belum ada GSM terhubung"}
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6F64]">
            <span>Estimasi biaya AI (Gemini)</span>
            <Cpu className="h-4 w-4 text-[#1D7A4F]" />
          </div>
          <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-[#14261D]">
            Rp {totalCostIdr.toLocaleString("id-ID")}
          </div>
          <p className="mt-1 text-xs text-[#6B7F74]">
            {totalTokens.toLocaleString("id-ID")} token • US${" "}
            {totalCostUsd.toFixed(4)}
          </p>
        </div>
      </div>

      {/* Soft Mint Highlight Banner (Mockup #1 & #3) */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#DAE7D8] bg-[#EDF4EC] px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#1D7A4F] shadow-sm">
            {canvaConn ? (
              <Sparkles className="h-4 w-4" />
            ) : (
              <Link2 className="h-4 w-4" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#14261D]">
              {canvaConn
                ? `Canva MCP aktif${canvaConn.display_name ? ` (${canvaConn.display_name})` : ""} — siap buat cerita baru.`
                : "Hubungkan akun Canva kamu ke Kivo Studio."}
            </h2>
            <p className="text-xs text-[#4F6B5D]">
              {canvaConn
                ? "Setiap generate di Studio Konten otomatis merakit desain editable di Canva dengan Gemini Vision QA."
                : "Login ke akun Canva milikmu via OAuth resmi agar Kivo bisa membuat desain carousel yang 100% bisa diedit."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canvaConn && <CanvaDisconnectButton />}
          {canvaConn ? (
            <Link
              href="/projects/new"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4E4D3] bg-white px-4 py-2 text-xs font-bold text-[#14261D] transition hover:bg-[#F7FAF6]"
            >
              <span>Buka Studio Konten</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#1D7A4F]" />
            </Link>
          ) : (
            <a
              href="/api/canva/connect?returnTo=/dashboard"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#16633F]"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Hubungkan Canva Sekarang</span>
            </a>
          )}
        </div>
      </div>

      {/* Main 2-Column Workspace (Mockup #1: Left List + Right Perlu Perhatianmu) */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Left: Proyek Konten Terbaru */}
        <section className="rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)] lg:col-span-8">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#14261D]">
                Proyek konten terbaru
              </h2>
              <p className="text-xs text-[#6B7F74]">
                Semua carousel dan draf konten dari Studio Kivo
              </p>
            </div>
            <Link
              href="/projects/new"
              className="text-xs font-semibold text-[#1D7A4F] hover:underline"
            >
              Buat baru →
            </Link>
          </div>

          {projects.length === 0 ? (
            <div className="mt-5 rounded-2xl border border-dashed border-[#D8E0D5] bg-[#F9FAF8] p-10 text-center">
              <Sparkles className="mx-auto mb-2.5 h-6 w-6 text-[#1D7A4F]" />
              <p className="text-sm font-semibold text-[#14261D]">
                Belum ada proyek konten
              </p>
              <p className="mt-1 text-xs text-[#6B7F74]">
                Unggah foto produk pertamamu di Studio Konten dan biarkan AI
                Kivo menyusunnya.
              </p>
              <Link
                href="/projects/new"
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#16633F]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Mulai di Studio Konten</span>
              </Link>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-[#EFF2EC]">
              {projects.map((p) => {
                const badge = STATUS_STYLE[p.status] || STATUS_STYLE.draft;
                return (
                  <Link
                    key={p.id}
                    href={`/projects/${p.id}`}
                    className="group flex items-center justify-between gap-4 py-3.5 transition hover:bg-[#FAFBF9] -mx-2 px-2 rounded-xl"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      {p.canva_thumbnail_url ? (
                        <img
                          src={p.canva_thumbnail_url}
                          alt={p.title}
                          className="h-12 w-10 shrink-0 rounded-lg border border-[#E5E9E2] object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E5E9E2] bg-[#F6F7F4] text-[#73857B]">
                          <ImageIcon className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[#14261D] group-hover:text-[#1D7A4F]">
                          {p.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#73857B]">
                          <span className="capitalize">{p.type}</span>
                          <span>•</span>
                          <span>
                            {new Date(p.created_at).toLocaleDateString("id-ID", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                          {p.canva_edit_url && (
                            <>
                              <span>•</span>
                              <span className="font-medium text-[#1D7A4F]">
                                Canva Ready
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <ChevronRight className="h-4 w-4 text-[#A4B3AA] transition group-hover:translate-x-0.5 group-hover:text-[#1D7A4F]" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Perlu Perhatianmu (Mockup #1) */}
        <aside className="rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)] lg:col-span-4">
          <h2 className="text-base font-bold text-[#14261D]">
            Perlu perhatianmu
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7F74]">
            Sedikit langkah, alur konten tetap lancar.
          </p>

          <div className="mt-5 space-y-4">
            {/* Item 1: Canva */}
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                  canvaConn
                    ? "bg-[#EDF4EC] text-[#1D7A4F]"
                    : "bg-amber-50 text-amber-600"
                }`}
              >
                {canvaConn ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <AlertTriangle className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#14261D]">
                  {canvaConn
                    ? "Koneksi Canva aktif"
                    : "Hubungkan akun Canva"}
                </div>
                <p className="mt-0.5 text-xs text-[#6B7F74]">
                  {canvaConn
                    ? "Siap mengirim desain baru & tarik PNG final."
                    : "Diperlukan agar desain carousel langsung editable."}
                </p>
                <a
                  href="/api/canva/connect?returnTo=/dashboard"
                  className="mt-1 inline-block text-xs font-semibold text-[#1D7A4F] hover:underline"
                >
                  {canvaConn ? "Ganti akun Canva →" : "Hubungkan sekarang →"}
                </a>
              </div>
            </div>

            {/* Item 2: Brand Kit */}
            <div className="flex items-start gap-3 border-t border-[#EFF2EC] pt-4">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FDF6EB] text-amber-700">
                <Palette className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#14261D]">
                  {brandKitCount > 0
                    ? `${brandKitCount} Identitas Brand tersimpan`
                    : "Lengkapi Identitas Brand / GSM"}
                </div>
                <p className="mt-0.5 text-xs text-[#6B7F74]">
                  Unggah GSM, logo PNG, &amp; link acuan Canva agar desain
                  konsisten.
                </p>
                <Link
                  href="/brand-kits"
                  className="mt-1 inline-block text-xs font-semibold text-amber-700 hover:underline"
                >
                  Kelola identitas brand →
                </Link>
              </div>
            </div>

            {/* Item 3: Konten siap ditinjau */}
            <div className="flex items-start gap-3 border-t border-[#EFF2EC] pt-4">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EDF4EC] text-[#1D7A4F]">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#14261D]">
                  {latestReady
                    ? `${latestReady.title} siap ditinjau`
                    : "Siap buat carousel pertamamu"}
                </div>
                <p className="mt-0.5 text-xs text-[#6B7F74]">
                  {latestReady
                    ? "Buka di Canva untuk polesan akhir atau salin caption-nya."
                    : "Cukup unggah foto produk & ceritakan ide singkatmu."}
                </p>
                <Link
                  href={
                    latestReady ? `/projects/${latestReady.id}` : "/projects/new"
                  }
                  className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#1D7A4F] hover:underline"
                >
                  <span>
                    {latestReady ? "Tinjau konten" : "Buka Studio Konten"}
                  </span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            </div>

            {/* Item 4: Video Fase 2 Aktif */}
            <div className="flex items-start gap-3 border-t border-[#EFF2EC] pt-4">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EDF4EC] text-[#1D7A4F]">
                <Film className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#14261D]">
                  Engine Video (FFmpeg + Remotion) Aktif
                </div>
                <p className="mt-0.5 text-xs text-[#6B7F74]">
                  Potong jeda otomatis, subtitle animasi, &amp; Live Player 9:16 siap dipakai.
                </p>
                <Link
                  href="/projects/new"
                  className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#1D7A4F] hover:underline"
                >
                  <span>Buat video pendek</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}
