import type { Metadata } from "next";
import { embedAncestors } from "@/lib/securityPolicy.mjs";
import EmbedApp from "@/components/embed/EmbedApp";

/**
 * Full-screen 3D viewer hosted by the CineView Chrome extension.
 *
 * Intentionally excluded from the main site chrome: no navbar, no catalogue,
 * no index links. It renders exactly one hall, supplied at runtime by the
 * content script on the host page.
 */
export const metadata: Metadata = {
  title: "CineView 3D: live seat map",
  description: "A real-time 3D view of the seat map you are looking at.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function EmbedPage() {
  const origins = embedAncestors(process.env.EMBED_ALLOWED_ORIGINS).split(" ").filter(origin => origin !== "'self'");
  return <EmbedApp allowedOrigins={origins} />;
}
