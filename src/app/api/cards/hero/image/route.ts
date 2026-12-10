import { type NextRequest } from "next/server";
import { heroPool, isHeroImage } from "@/lib/cards/hero-pool";

// Respaldo para las texturas de la portada si el navegador no puede cargar la
// imagen directo de Scryfall (WebGL exige CORS). Solo sirve imágenes de la
// lista de /api/cards/hero, así que no es un proxy abierto.
export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get("u") ?? "";
  await heroPool();
  if (!isHeroImage(url)) return new Response("Imagen no permitida", { status: 404 });

  const upstream = await fetch(url, {
    headers: { "User-Agent": "MesaMTG/0.2 (mesa privada entre amigos)" },
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const type = upstream?.headers.get("content-type")?.split(";")[0].trim() ?? "";
  if (!upstream?.ok || !upstream.body || !type.startsWith("image/")) {
    return new Response("No se pudo cargar la imagen", { status: 502 });
  }
  return new Response(upstream.body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
