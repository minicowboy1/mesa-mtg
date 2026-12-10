import { NextResponse, type NextRequest } from "next/server";
import { ScryfallError, searchTokens } from "@/lib/cards/scryfall";
import { MissingServiceKeyError, createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const MAX_RESULTS = 48;

export interface TokenSearchResult {
  ok: boolean;
  message?: string;
  ids: string[];
}

// Busca fichas en Scryfall desde el servidor y las deja en scryfall_cache para
// que el navegador lea sus datos (nombre, tipo, imagen enlazada) como con las cartas.
export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims) return NextResponse.json<TokenSearchResult>({ ok: false, message: "Tu sesión expiró.", ids: [] }, { status: 401 });

  const query = (request.nextUrl.searchParams.get("q") ?? "").trim();
  if (query.length < 2) return NextResponse.json<TokenSearchResult>({ ok: true, ids: [] });

  try {
    const cards = (await searchTokens(query)).slice(0, MAX_RESULTS);
    if (cards.length > 0) {
      const now = new Date().toISOString();
      const { error } = await createSupabaseAdminClient()
        .from("scryfall_cache")
        .upsert(cards.map((card) => ({ id: card.id, data: card, fetched_at: now })));
      if (error) throw new Error(error.message);
    }
    return NextResponse.json<TokenSearchResult>({ ok: true, ids: cards.map((c) => c.id) });
  } catch (error) {
    const message =
      error instanceof MissingServiceKeyError
        ? error.message
        : error instanceof ScryfallError
          ? "Scryfall no respondió. Reintenta en un rato."
          : "No se pudo buscar fichas.";
    return NextResponse.json<TokenSearchResult>({ ok: false, message, ids: [] }, { status: 502 });
  }
}
