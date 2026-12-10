import type { NextRequest } from "next/server";

/**
 * Origen público de la app para redirecciones. Detrás del proxy de Railway la
 * URL interna puede ser http://localhost:PORT, así que se prefiere
 * NEXT_PUBLIC_SITE_URL y luego las cabeceras x-forwarded-*.
 */
export function siteOrigin(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, "");
  const host = request.headers.get("x-forwarded-host");
  if (host) {
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
    return `${proto}://${host}`;
  }
  return request.nextUrl.origin;
}
