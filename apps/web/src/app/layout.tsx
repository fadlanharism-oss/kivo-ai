import type { Metadata } from "next";
import "./globals.css";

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
    <html lang="id" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#F6F7F4] font-sans text-[#14261D] antialiased selection:bg-[#B9F36B]/50 selection:text-[#133827]"
      >
        {children}
      </body>
    </html>
  );
}
