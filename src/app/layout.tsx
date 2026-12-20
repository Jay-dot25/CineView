import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "CineView: seat maps in 3D for Vijayawada cinemas",
    template: "%s | CineView",
  },
  description:
    "Compare seats at Capital Cinemas, INOX LEPL Icon and Cinepolis PVP Square in Vijayawada, Andhra Pradesh. Every 3D hall is rebuilt from the exact 2D seat map so you can sit in a seat before you pay.",
  applicationName: "CineView",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#111214",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    /* Browser extensions inject attributes into <html> and <body> before React
       hydrates (Grammarly's `data-new-gr-c-s-check-loaded`, for one), and Next
       then reports a hydration mismatch it cannot fix. The mismatch is not ours
       and is harmless, so it is silenced at the two elements that receive it. */
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
