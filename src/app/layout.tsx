import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Dubbing Studio",
  description: "Browser-based AI dubbing studio with waveform timeline and local TTS",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#0B0C10] text-[#E8EAF0] antialiased">
        {children}
      </body>
    </html>
  );
}
