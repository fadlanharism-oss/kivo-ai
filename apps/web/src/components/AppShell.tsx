"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutGrid,
  Package,
  ShoppingBag,
  BarChart3,
  Sparkles,
  Palette,
  LogOut,
  Menu,
  X,
  ChevronsUpDown,
  Link2,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface WorkspaceMeta {
  email: string | null;
  fullName: string;
  creditBalance: number;
  primaryBrandName: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "KV";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function AppShell({
  pageTitle,
  email,
  fullName,
  creditBalance,
  primaryBrandName,
  children,
}: {
  pageTitle: string;
  email?: string | null;
  fullName?: string | null;
  creditBalance?: number | null;
  primaryBrandName?: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [canvaConnected, setCanvaConnected] = useState<boolean | null>(null);
  const [canvaName, setCanvaName] = useState<string | null>(null);
  const [ws, setWs] = useState<WorkspaceMeta | null>(null);

  useEffect(() => {
    fetch("/api/canva/status")
      .then((r) => r.json())
      .then((d) => {
        setCanvaConnected(Boolean(d.connected));
        setCanvaName(d.displayName ?? null);
        if (d.workspace) setWs(d.workspace);
      })
      .catch(() => {});
  }, []);

  async function handleLogout() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const displayBrand = (
    primaryBrandName ||
    ws?.primaryBrandName ||
    "KIVO"
  ).toUpperCase();
  const displayName =
    fullName || ws?.fullName || email?.split("@")[0] || "Pemilik Toko";
  const displayEmail = email || ws?.email || "";
  const displayCredits =
    typeof creditBalance === "number"
      ? creditBalance
      : typeof ws?.creditBalance === "number"
        ? ws.creditBalance
        : null;

  const isStudioRoute =
    pathname === "/projects/new" || pathname.startsWith("/projects/");

  const mainNav = [
    {
      href: "/dashboard",
      label: "Dashboard",
      icon: LayoutGrid,
      active: pathname === "/dashboard",
    },
    {
      href: "/projects/new",
      label: "Studio",
      icon: Sparkles,
      active: isStudioRoute,
    },
    {
      href: "/brand-kits",
      label: "Identitas Brand",
      icon: Palette,
      active: pathname === "/brand-kits",
    },
  ];

  const erpPreviewNav = [
    { label: "Produk", icon: Package },
    { label: "Pesanan", icon: ShoppingBag },
    { label: "Laporan", icon: BarChart3 },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#133827] text-white">
      {/* Brand Wordmark */}
      <div className="flex items-center justify-between px-5 pt-6 pb-5">
        <Link href="/dashboard" className="flex items-baseline gap-0.5">
          <span className="text-[26px] font-extrabold leading-none tracking-tight text-[#B9F36B]">
            kivo.
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-[#A5C0B2] hover:bg-[#1E4B36] hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Workspace Switcher Card */}
      <div className="px-4 pb-5">
        <Link
          href="/brand-kits"
          className="flex items-center justify-between gap-2.5 rounded-xl border border-[#27523D] bg-[#1A422F] px-3 py-2.5 transition hover:bg-[#204E38]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2A5A42] text-xs font-extrabold text-[#B9F36B]">
              {displayBrand.slice(0, 1)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold tracking-wide text-white">
                {displayBrand}
              </div>
              <div className="truncate text-[11px] text-[#97B8A7]">
                {canvaConnected
                  ? "Canva MCP terhubung"
                  : "Studio Konten aktif"}
              </div>
            </div>
          </div>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[#86AA97]" />
        </Link>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 px-3">
        {mainNav.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13.5px] font-medium transition ${
                item.active
                  ? "bg-[#244B37] font-semibold text-white shadow-sm"
                  : "text-[#A7C4B5] hover:bg-[#1A422F] hover:text-white"
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] ${
                  item.active ? "text-[#B9F36B]" : "text-[#8FB09E]"
                }`}
              />
              <span>{item.label}</span>
            </Link>
          );
        })}

        {/* ERP Future Modules */}
        <div className="pt-5 pb-1.5 px-3">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6D9481]">
            Modul ERP (Segera)
          </span>
        </div>
        {erpPreviewNav.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              title={`Modul ${item.label} akan hadir pada tahap ERP berikutnya`}
              className="flex cursor-not-allowed items-center justify-between rounded-xl px-3.5 py-2 text-[13px] text-[#6D9481]/85"
            >
              <div className="flex items-center gap-3">
                <Icon className="h-[17px] w-[17px]" />
                <span>{item.label}</span>
              </div>
              <span className="rounded-md bg-[#1A422F] px-1.5 py-0.5 text-[10px] font-semibold text-[#8BB09D]">
                Segera
              </span>
            </div>
          );
        })}
      </nav>

      {/* Bottom Footer */}
      <div className="border-t border-[#1F4834] p-4">
        {displayCredits !== null && (
          <div className="mb-3 rounded-xl bg-[#1A422F] px-3.5 py-2.5">
            <div className="text-[11px] text-[#97B8A7]">Saldo Kredit AI</div>
            <div className="mt-0.5 text-sm font-bold text-[#B9F36B]">
              {displayCredits.toLocaleString("id-ID")} kredit
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          title={displayEmail ? `Keluar (${displayEmail})` : "Keluar"}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#A5C0B2] transition hover:bg-[#1A422F] hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          <span>Keluar dari akun</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F6F7F4] text-[#14261D]">
      {/* Desktop Fixed Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#0B2217]/50 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-h-screen flex-1 flex-col lg:pl-60">
        {/* Top White Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-[#E6EAE3] bg-white px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-[#E5E9E2] p-2 text-[#14261D] hover:bg-[#F6F7F4] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-[13px]">
              <span className="font-semibold tracking-wide text-[#73857B]">
                {displayBrand}
              </span>
              <span className="text-[#C1CBC4]">/</span>
              <span className="font-semibold text-[#14261D]">{pageTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-5">
            {canvaConnected !== null &&
              (canvaConnected ? (
                <Link
                  href="/dashboard"
                  title={
                    canvaName
                      ? `Canva MCP aktif (${canvaName})`
                      : "Canva MCP terhubung"
                  }
                  className="hidden items-center gap-1.5 text-xs font-medium text-[#4E6458] hover:text-[#14261D] sm:inline-flex"
                >
                  <span className="h-2 w-2 rounded-full bg-[#1D7A4F]" />
                  <span>Canva tersinkron</span>
                </Link>
              ) : (
                <a
                  href={`/api/canva/connect?returnTo=${encodeURIComponent(pathname || "/dashboard")}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4E4D3] bg-[#EDF4EC] px-3 py-1.5 text-xs font-semibold text-[#1D7A4F] transition hover:bg-[#E1EFE0]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>Hubungkan Canva</span>
                </a>
              ))}

            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E8F0E8] text-xs font-bold text-[#1A422F]">
                {getInitials(displayName)}
              </div>
              <div className="hidden text-left leading-tight sm:block">
                <div className="text-xs font-semibold text-[#14261D]">
                  {displayName}
                </div>
                <div className="text-[11px] text-[#73857B]">Pemilik toko</div>
              </div>
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-7 sm:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
