import { NextResponse, connection } from "next/server";
import { heroPool } from "@/lib/cards/hero-pool";

// Cartas reales para la escena de la portada. Es pública (la ve quien aún no
// entró) y solo devuelve nombres e imágenes de una lista que el servidor
// pide a Scryfall pocas veces al día.
export async function GET() {
  await connection();
  const cards = await heroPool();
  return NextResponse.json({ cards }, { headers: { "Cache-Control": "public, max-age=3600" } });
}
