import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { ImportErrorCode, ImportFailure, ImportSuccess } from "@/lib/decks/import-types";
import { resolveDeck } from "@/lib/decks/resolve";
import { describeError, isMissingMigration } from "@/lib/room/errors";
import type { Json } from "@/lib/supabase/database.types";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Importa un mazo para el jugador en una sala y lo guarda también en su cuenta.

const bodySchema = z.object({ roomId: z.uuid(), source: z.literal("list"), text: z.string().min(1).max(30_000) });

function fail(code: ImportErrorCode, message: string, status: number) {
  return NextResponse.json<ImportFailure>({ ok: false, code, message }, { status });
}

export async function POST(request: NextRequest) {
  try {
    return await importDeck(request);
  } catch (error) {
    // Timeouts, errores de red o de caché inesperados: JSON (no una página 500)
    // para que el cliente muestre un mensaje de verdad.
    console.error("decks/import", error);
    return fail("scryfall_unavailable", "No pudimos traer los datos de las cartas. Reintenta en un rato.", 502);
  }
}

async function importDeck(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims) return fail("unauthorized", "Tu sesión expiró. Vuelve a entrar.", 401);

  const parsedBody = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) return fail("invalid_request", "Solicitud inválida.", 400);
  const body = parsedBody.data;

  // RLS: solo un miembro puede leer la sala. Los espectadores también, así que
  // se exige asiento antes de gastar pedidos a Scryfall.
  const [{ data: room }, { data: seat }] = await Promise.all([
    supabase.from("rooms").select("id, format").eq("id", body.roomId).maybeSingle(),
    supabase.from("seats").select("user_id").eq("room_id", body.roomId).eq("user_id", claims.claims.sub).maybeSingle(),
  ]);
  if (!room || !seat) return fail("not_a_member", "No estás sentado en esta sala.", 403);

  const resolved = await resolveDeck({ source: "list", text: body.text });
  if (!resolved.ok) return fail(resolved.code, resolved.message, resolved.status);
  const deck = resolved.deck;
  const warnings = [...deck.warnings];

  // No se bloquea nada por formato: solo se avisa.
  const deckIsCommander = deck.format.toLowerCase() === "commander" || deck.commanderCount > 0;
  if (deckIsCommander && room.format !== "commander") {
    warnings.push("El mazo es de Commander y la mesa no: igual dejamos el comandante en la zona de mando.");
  } else if (room.format === "commander" && deck.commanderCount === 0) {
    warnings.push("La mesa es Commander pero el mazo no trae comandante: muévelo a la zona de mando a mano.");
  }

  const { data, error } = await supabase.rpc("save_deck", {
    p_room: body.roomId,
    p_name: deck.name,
    p_format: deck.format,
    p_source: deck.source,
    p_source_ref: deck.sourceRef,
    p_cards: deck.cards,
  });
  if (error) return fail("save_failed", describeError(error), 400);

  let accountError: string | undefined;
  const { error: saveError } = await supabase.rpc("save_user_deck", {
    p_name: deck.name,
    p_format: deck.format || room.format,
    p_source: deck.source,
    p_source_ref: deck.sourceRef,
    p_command_label: deck.command.join(", "),
    p_cards: deck.cards,
  });
  if (saveError) {
    console.error("save_user_deck", saveError);
    accountError = isMissingMigration(saveError)
      ? "Quedó en esta mesa, pero no en tu cuenta: falta activar los mazos guardados en Supabase (migración de mazos)."
      : `Quedó en esta mesa, pero no en tu cuenta. ${describeError(saveError)}`;
  }

  const events = (data as { events?: Json[] } | null)?.events ?? [];
  return NextResponse.json<ImportSuccess>({
    ok: true,
    deck: {
      name: deck.name,
      format: deck.format,
      main: deck.main,
      sideboard: deck.sideboard,
      command: deck.command,
      saved: !saveError,
      accountError,
    },
    warnings,
    events,
  });
}
