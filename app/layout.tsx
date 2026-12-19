import type { Metadata } from "next";
import { DM_Mono, Fraunces, Hanken_Grotesk } from "next/font/google";
import "./globals.css";

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
});

const hanken = Hanken_Grotesk({
  subsets: ["latin"],
  variable: "--font-hanken",
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Pitch Labs Network",
  description: "A members-only network connecting founders with experienced advisors.",
  // Transparent microphone; the tint follows the browser theme so it shows on
  // both light and dark tab strips.
  icons: {
    icon: [
      { url: "/brand/mark-for-light-bg.png", type: "image/png", media: "(prefers-color-scheme: light)" },
      { url: "/brand/mark-for-dark-bg.png", type: "image/png", media: "(prefers-color-scheme: dark)" },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${fraunces.variable} ${hanken.variable} ${dmMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
