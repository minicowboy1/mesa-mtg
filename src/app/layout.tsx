import type { Metadata, Viewport } from "next";
import { Cinzel } from "next/font/google";
import "./globals.css";

// Capitulares de aire fantástico para títulos (self-hosted por next/font).
const display = Cinzel({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-cinzel", display: "swap" });

export const metadata: Metadata = {
  title: { default: "MesaMTG", template: "%s · MesaMTG" },
  description: "Mesa virtual para jugar Magic con amigos. Sin motor de reglas: como en la mesa de tu casa.",
};

export const viewport: Viewport = {
  themeColor: "#0a2118",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`h-full antialiased ${display.variable}`}>
      <body className="flex min-h-full flex-col font-sans">{children}</body>
    </html>
  );
}
