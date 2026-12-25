import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Condensed } from "next/font/google";
import { PageLoader } from "@/components/page-loader";
import "./globals.css";

const sofia = Sofia_Sans({ variable: "--font-sofia", subsets: ["latin", "cyrillic"] });
const sofiaCondensed = Sofia_Sans_Condensed({
  variable: "--font-sofia-condensed",
  subsets: ["latin", "cyrillic"],
});

const siteUrl = process.env.SITE_URL;
const description = "Меню и поръчки. Пловдив, ул. Воден 1. Резервации: 089 888 3828.";

export const metadata: Metadata = {
  // Sharing pictures need a full address.
  metadataBase: siteUrl && URL.canParse(siteUrl) ? new URL(siteUrl) : undefined,
  title: { default: "BREW Bar & Dinner, Пловдив", template: "%s | BREW" },
  description,
  openGraph: { type: "website", locale: "bg_BG", siteName: "BREW Bar & Dinner", description },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#111112" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="bg" data-scroll-behavior="smooth" className={`${sofia.variable} ${sofiaCondensed.variable} antialiased`}>
      <body className="min-h-dvh">
        <PageLoader />
        {children}
      </body>
    </html>
  );
}
