"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Palette,
  Sparkles,
  Upload,
  Sliders,
  Trash2,
  Loader2,
  CheckCircle2,
  RefreshCw,
  Link2,
  Check,
  X,
  ArrowRight,
} from "lucide-react";
import {
  APPROVED_GOOGLE_FONTS,
  DEFAULT_BRAND_TOKENS,
  type BrandDesignTokens,
} from "@studio/shared";
import { AppShell } from "@/components/AppShell";

interface BrandKitRecord {
  id: string;
  name: string;
  business_description: string | null;
  source_type: string;
  design_tokens: BrandDesignTokens;
  canva_reference_design_ids?: string[];
  status: string;
  error_message: string | null;
  created_at: string;
}

async function uploadFileViaPresign(
  file: File,
  scope: "brand_source" | "brand_logo"
): Promise<{ r2Key: string; publicUrl: string }> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("scope", scope);

  const res = await fetch("/api/uploads/direct", {
    method: "POST",
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Gagal upload gambar ke Cloudflare R2");
  }

  return { r2Key: data.r2Key, publicUrl: data.publicUrl };
}

export default function BrandKitsPage() {
  const [kits, setKits] = useState<BrandKitRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [tab, setTab] = useState<"gsm" | "ai" | "manual">("gsm");

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [vibe, setVibe] = useState("");
  const [gsmFiles, setGsmFiles] = useState<File[]>([]);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [canvaRefText, setCanvaRefText] = useState("");
  const [manualTokens, setManualTokens] =
    useState<BrandDesignTokens>(DEFAULT_BRAND_TOKENS);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [editingCanvaKitId, setEditingCanvaKitId] = useState<string | null>(
    null
  );
  const [editingCanvaText, setEditingCanvaText] = useState("");
  const [savingCanvaRef, setSavingCanvaRef] = useState(false);

  async function fetchKits() {
    setLoadingList(true);
    try {
      const res = await fetch("/api/brand-kits");
      const data = await res.json();
      if (res.ok) setKits(data.brandKits || []);
    } finally {
      setLoadingList(false);
    }
  }

  useEffect(() => {
    fetchKits();
  }, []);

  useEffect(() => {
    const hasExtracting = kits.some((k) => k.status === "extracting");
    if (!hasExtracting) return;
    const timer = setInterval(fetchKits, 3000);
    return () => clearInterval(timer);
  }, [kits]);

  async function handleAutoGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/brand-kits/auto-generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          businessDescription: description,
          preferredVibe: vibe,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal auto-generate");
      setSuccess(`Identitas Brand "${data.brandKit.name}" berhasil dirancang AI!`);
      setName("");
      setDescription("");
      setVibe("");
      await fetchKits();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadGsm(e: React.FormEvent) {
    e.preventDefault();
    if (gsmFiles.length === 0) {
      setError("Pilih minimal 1 gambar GSM / Moodboard (JPG/PNG).");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const keys: string[] = [];
      for (const file of gsmFiles.slice(0, 4)) {
        const uploaded = await uploadFileViaPresign(file, "brand_source");
        keys.push(uploaded.r2Key);
      }
      let logoR2Key: string | null = null;
      if (logoFile) {
        const uploadedLogo = await uploadFileViaPresign(logoFile, "brand_logo");
        logoR2Key = uploadedLogo.r2Key;
      }
      const canvaReferenceLinks = canvaRefText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      const res = await fetch("/api/brand-kits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          businessDescription: description,
          sourceType: "uploaded_gsm",
          sourceR2Keys: keys,
          logoR2Key,
          canvaReferenceLinks,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan GSM");
      setSuccess(
        "GSM/Moodboard masuk antrean Gemini Vision AI! Status akan refresh otomatis dalam beberapa detik."
      );
      setName("");
      setDescription("");
      setGsmFiles([]);
      setLogoFile(null);
      setCanvaRefText("");
      await fetchKits();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal upload GSM");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleManualSave(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/brand-kits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          businessDescription: description,
          sourceType: "manual",
          designTokens: manualTokens,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan Brand Kit");
      setSuccess(`Identitas Brand "${data.brandKit.name}" tersimpan!`);
      setName("");
      setDescription("");
      await fetchKits();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    await fetch(`/api/brand-kits/${id}`, { method: "DELETE" });
    await fetchKits();
  }

  function startEditingCanvaRef(kit: BrandKitRecord) {
    setEditingCanvaKitId(kit.id);
    setEditingCanvaText((kit.canva_reference_design_ids ?? []).join("\n"));
    setError(null);
  }

  async function saveCanvaRef(kitId: string) {
    setSavingCanvaRef(true);
    setError(null);
    setSuccess(null);
    try {
      const canvaReferenceLinks = editingCanvaText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const res = await fetch(`/api/brand-kits/${kitId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canvaReferenceLinks }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal menyimpan link acuan Canva");
      }
      setEditingCanvaKitId(null);
      setEditingCanvaText("");
      setSuccess("Link acuan desain Canva berhasil diperbarui!");
      await fetchKits();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setSavingCanvaRef(false);
    }
  }

  return (
    <AppShell pageTitle="Identitas Brand">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-[#14261D]">
            Identitas Brand
          </h1>
          <p className="mt-1 text-sm text-[#5B6F64]">
            Simpan GSM, logo PNG, palet warna, &amp; gaya bahasa sekali saja
            agar semua konten dari Studio Kivo selalu konsisten.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={fetchKits}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE2D9] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#14261D] transition hover:bg-[#F1F4EF]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#5B6F64]" />
            <span>Refresh</span>
          </button>
          <Link
            href="/projects/new"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D7A4F] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#16633F]"
          >
            <span>Ke Studio Konten</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      <div className="mt-7 grid gap-6 lg:grid-cols-12">
        {/* Form Card */}
        <div className="rounded-2xl border border-[#E5E9E2] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,30,0.03)] lg:col-span-7">
          <div className="flex gap-1.5 rounded-xl bg-[#F2F5F0] p-1">
            {[
              { id: "gsm", label: "Upload GSM / Moodboard", icon: Upload },
              { id: "ai", label: "Auto-Generate AI", icon: Sparkles },
              { id: "manual", label: "Manual", icon: Sliders },
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id as "gsm" | "ai" | "manual")}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
                    active
                      ? "bg-white text-[#14261D] shadow-sm"
                      : "text-[#5B6F64] hover:text-[#14261D]"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${active ? "text-[#1D7A4F]" : ""}`}
                  />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {error}
            </div>
          )}
          {success && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#CBE0CA] bg-[#EDF4EC] p-3 text-xs text-[#165A3A]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1D7A4F]" />
              <span>{success}</span>
            </div>
          )}

          {tab === "gsm" && (
            <form onSubmit={handleUploadGsm} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Nama Brand
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Kickbrite"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Unggah Gambar GSM / Moodboard / Contoh Feed (Maks 4 gambar)
                </label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) =>
                    setGsmFiles(Array.from(e.target.files || []).slice(0, 4))
                  }
                  className="w-full rounded-xl border border-dashed border-[#CBD4C8] bg-[#F9FAF8] p-4 text-xs text-[#4F6B5D] file:mr-3 file:rounded-lg file:border-0 file:bg-[#EDF4EC] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#1D7A4F]"
                />
                {gsmFiles.length > 0 && (
                  <p className="mt-1.5 text-xs font-medium text-[#1D7A4F]">
                    {gsmFiles.length} file dipilih:{" "}
                    {gsmFiles.map((f) => f.name).join(", ")}
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Logo Brand (PNG transparan — otomatis dipasang di setiap slide)
                </label>
                <input
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  onChange={(e) => setLogoFile(e.target.files?.[0] ?? null)}
                  className="w-full rounded-xl border border-dashed border-[#CBD4C8] bg-[#F9FAF8] p-3 text-xs text-[#4F6B5D] file:mr-3 file:rounded-lg file:border-0 file:bg-[#EDF4EC] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#1D7A4F]"
                />
                {logoFile && (
                  <p className="mt-1 text-xs font-medium text-[#1D7A4F]">
                    Logo dipilih: {logoFile.name}
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Link Contoh Desain Canva Lama (Opsional, 1 link per baris)
                </label>
                <textarea
                  rows={2}
                  value={canvaRefText}
                  onChange={(e) => setCanvaRefText(e.target.value)}
                  placeholder="https://www.canva.com/design/DAHxxxxxxxx/edit"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Catatan Tambahan Bisnis (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Bantu AI memahami karakter & produk brand kamu..."
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D7A4F] py-3 text-sm font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                <span>Upload &amp; Ekstrak dengan Gemini Vision</span>
              </button>
            </form>
          )}

          {tab === "ai" && (
            <form onSubmit={handleAutoGenerate} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Nama Brand / Toko
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Kopi Senja Nusantara"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Deskripsi Bisnis &amp; Produk
                </label>
                <textarea
                  required
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Contoh: Brand perawatan sepatu lokal untuk anak muda aktif usia 18–30 tahun..."
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Nuansa Visual yang Diinginkan (Opsional)
                </label>
                <input
                  value={vibe}
                  onChange={(e) => setVibe(e.target.value)}
                  placeholder="Contoh: Hangat, earthy, minimalis modern"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D7A4F] py-3 text-sm font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>Generate Identitas Brand Otomatis</span>
              </button>
            </form>
          )}

          {tab === "manual" && (
            <form onSubmit={handleManualSave} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Nama Brand
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Brand Pribadi"
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(
                  [
                    ["primary", "Primary"],
                    ["accent", "Accent"],
                    ["background", "Background"],
                    ["textPrimary", "Text"],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex flex-col gap-1 rounded-xl border border-[#E5E9E2] bg-[#F9FAF8] p-2.5 text-xs text-[#5B6F64]"
                  >
                    <span>{label}</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={manualTokens.palette[key]}
                        onChange={(e) =>
                          setManualTokens((prev) => ({
                            ...prev,
                            palette: {
                              ...prev.palette,
                              [key]: e.target.value,
                            },
                          }))
                        }
                        className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent"
                      />
                      <span className="font-mono text-[11px] font-semibold text-[#14261D]">
                        {manualTokens.palette[key]}
                      </span>
                    </div>
                  </label>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Font Judul
                  </label>
                  <select
                    value={manualTokens.typography.headingFont}
                    onChange={(e) =>
                      setManualTokens((prev) => ({
                        ...prev,
                        typography: {
                          ...prev.typography,
                          headingFont: e.target.value,
                        },
                      }))
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2.5 text-sm text-[#14261D]"
                  >
                    {APPROVED_GOOGLE_FONTS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                    Font Body
                  </label>
                  <select
                    value={manualTokens.typography.bodyFont}
                    onChange={(e) =>
                      setManualTokens((prev) => ({
                        ...prev,
                        typography: {
                          ...prev.typography,
                          bodyFont: e.target.value,
                        },
                      }))
                    }
                    className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3 py-2.5 text-sm text-[#14261D]"
                  >
                    {APPROVED_GOOGLE_FONTS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#2E4338]">
                  Gaya Bahasa (Tone of Voice)
                </label>
                <input
                  value={manualTokens.toneOfVoice}
                  onChange={(e) =>
                    setManualTokens((prev) => ({
                      ...prev,
                      toneOfVoice: e.target.value,
                    }))
                  }
                  className="w-full rounded-xl border border-[#DCE2D9] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#14261D]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D7A4F] py-3 text-sm font-bold text-white transition hover:bg-[#16633F] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Simpan Identitas Brand</span>
              </button>
            </form>
          )}
        </div>

        {/* Saved Brand Kits List */}
        <div className="space-y-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#14261D]">
              Brand Kit Tersimpan ({kits.length})
            </h2>
          </div>

          {loadingList ? (
            <div className="flex items-center gap-2 rounded-2xl border border-[#E5E9E2] bg-white p-6 text-sm text-[#5B6F64]">
              <Loader2 className="h-4 w-4 animate-spin text-[#1D7A4F]" />
              <span>Memuat...</span>
            </div>
          ) : kits.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#D8E0D5] bg-white p-8 text-center">
              <Palette className="mx-auto mb-2 h-6 w-6 text-[#1D7A4F]" />
              <p className="text-sm font-semibold text-[#14261D]">
                Belum ada Identitas Brand
              </p>
              <p className="mt-1 text-xs text-[#6B7F74]">
                Unggah GSM atau buat otomatis dengan AI di sebelah kiri.
              </p>
            </div>
          ) : (
            kits.map((kit) => {
              const pal = kit.design_tokens?.palette;
              return (
                <div
                  key={kit.id}
                  className="rounded-2xl border border-[#E5E9E2] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,30,0.03)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#14261D]">
                        {kit.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-[#6B7F74]">
                        {kit.source_type} •{" "}
                        <span
                          className={`font-semibold ${
                            kit.status === "ready"
                              ? "text-[#1D7A4F]"
                              : kit.status === "failed"
                                ? "text-red-600"
                                : "text-amber-600"
                          }`}
                        >
                          {kit.status === "ready"
                            ? "Siap dipakai"
                            : kit.status}
                        </span>
                      </p>
                      {kit.status === "failed" && kit.error_message && (
                        <p className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] text-red-700">
                          Gagal ekstrak GSM: {kit.error_message}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(kit.id)}
                      className="rounded-lg p-1.5 text-[#85968C] transition hover:bg-red-50 hover:text-red-600"
                      title="Hapus Brand Kit"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {pal && (
                    <div className="mt-3.5 flex items-center gap-2">
                      {[
                        pal.primary,
                        pal.secondary,
                        pal.accent,
                        pal.background,
                      ].map((hex, i) => (
                        <div
                          key={`${kit.id}-${i}`}
                          title={hex}
                          style={{ backgroundColor: hex }}
                          className="h-7 w-7 rounded-lg border border-black/10"
                        />
                      ))}
                      <span className="ml-1.5 text-xs font-medium text-[#5B6F64]">
                        {kit.design_tokens?.typography?.headingFont} /{" "}
                        {kit.design_tokens?.typography?.bodyFont}
                      </span>
                    </div>
                  )}

                  {kit.design_tokens?.toneOfVoice && (
                    <p className="mt-3 text-xs leading-relaxed text-[#5B6F64]">
                      {kit.design_tokens.toneOfVoice}
                    </p>
                  )}

                  {kit.design_tokens?.photoTreatment && (
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium text-[#42584D]">
                      <span className="rounded-md bg-[#F2F5F0] px-2 py-0.5">
                        {kit.design_tokens.visualStyle}
                      </span>
                      <span className="rounded-md bg-[#F2F5F0] px-2 py-0.5">
                        {kit.design_tokens.photoTreatment}
                      </span>
                      <span className="rounded-md bg-[#F2F5F0] px-2 py-0.5">
                        {kit.design_tokens.cornerRadius}
                      </span>
                    </div>
                  )}

                  {/* Inline editor Link Acuan Canva */}
                  <div className="mt-4 border-t border-[#EFF2EC] pt-3">
                    {editingCanvaKitId === kit.id ? (
                      <div className="space-y-2">
                        <label className="block text-[11px] font-semibold text-[#1D7A4F]">
                          Tempel Link / ID Desain Canva Acuan (1 per baris)
                        </label>
                        <textarea
                          rows={2}
                          value={editingCanvaText}
                          onChange={(e) => setEditingCanvaText(e.target.value)}
                          placeholder="https://www.canva.com/design/DAHxxxxxxx/edit"
                          className="w-full rounded-lg border border-[#DCE2D9] bg-[#F9FAF8] px-2.5 py-2 text-xs text-[#14261D] outline-none focus:border-[#1D7A4F] focus:bg-white"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingCanvaRef}
                            onClick={() => saveCanvaRef(kit.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1D7A4F] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#16633F] disabled:opacity-60"
                          >
                            {savingCanvaRef ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Check className="h-3 w-3" />
                            )}
                            Simpan
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCanvaKitId(null)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#DCE2D9] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#5B6F64] hover:bg-[#F6F7F4]"
                          >
                            <X className="h-3 w-3" />
                            Batal
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-[#6B7F74]">
                          {(kit.canva_reference_design_ids?.length ?? 0) > 0
                            ? `Acuan Canva: ${kit.canva_reference_design_ids?.join(", ")}`
                            : "Acuan Canva otomatis dari akunmu"}
                        </span>
                        <button
                          type="button"
                          onClick={() => startEditingCanvaRef(kit)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#D4E4D3] bg-[#EDF4EC] px-2.5 py-1 text-[11px] font-semibold text-[#1D7A4F] hover:bg-[#E1EFE0]"
                        >
                          <Link2 className="h-3 w-3" />
                          {(kit.canva_reference_design_ids?.length ?? 0) > 0
                            ? "Ubah Acuan"
                            : "+ Link Canva"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </AppShell>
  );
}
