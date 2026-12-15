import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

export const metadata: Metadata = {
  title: "kivo. — Studio Konten & ERP UMKM",
  description:
    "Platform otomatisasi Studio Konten (Carousel Canva MCP & Video AI) berbasis Identitas Brand untuk UMKM dan kreator Indonesia.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id" className={plusJakarta.variable} suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#F6F7F4] font-sans text-[#14261D] antialiased selection:bg-[#B9F36B]/50 selection:text-[#133827]"
      >
        {children}
      </body>
    </html>
  );
}
