"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Sparkles,
  LayoutDashboard,
  Palette,
  PlusCircle,
  LogOut,
  Coins,
  Link2,
  CheckCircle2,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function Navbar({
  email,
  creditBalance,
}: {
  email?: string | null;
  creditBalance?: number | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [canvaStatus, setCanvaStatus] = useState<{
    configured: boolean;
    connected: boolean;
    displayName: string | null;
  } | null>(null);

  useEffect(() => {
    fetch("/api/canva/status")
      .then((r) => r.json())
      .then((d) => setCanvaStatus(d))
      .catch(() => {});
  }, []);

  async function handleLogout() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const navItems = [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/brand-kits", label: "Brand Kit", icon: Palette },
    { href: "/projects/new", label: "Buat Carousel", icon: PlusCircle },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090d16]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/20">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <span className="text-base font-extrabold tracking-tight text-white">
              Kivo
            </span>
            <span className="ml-2 rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-cyan-300">
              Canva MCP
            </span>
          </div>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5">
          {canvaStatus &&
            (canvaStatus.connected ? (
              <span
                title={`Terhubung ke Canva${canvaStatus.displayName ? `: ${canvaStatus.displayName}` : ""}`}
                className="hidden items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-300 sm:inline-flex"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Canva Aktif</span>
              </span>
            ) : (
              <a
                href={`/api/canva/connect?returnTo=${encodeURIComponent(pathname || "/dashboard")}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold text-cyan-200 transition hover:bg-cyan-500/25"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>Hubungkan Canva</span>
              </a>
            ))}

          {typeof creditBalance === "number" && (
            <div className="flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
              <Coins className="h-3.5 w-3.5" />
              <span>{creditBalance.toLocaleString("id-ID")} Kredit</span>
            </div>
          )}
          {email && (
            <button
              onClick={handleLogout}
              title={`Keluar (${email})`}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
