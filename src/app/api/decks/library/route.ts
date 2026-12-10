import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { LibraryErrorCode, LibraryFailure, LibrarySaveSuccess } from "@/lib/decks/import-types";
import { resolveDeck } from "@/lib/decks/resolve";
import { describeError, isMissingMigration } from "@/lib/room/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// «Mis mazos»: guarda un mazo en la cuenta sin pasar por una sala. Sin `id` crea
// uno (o reemplaza el del mismo nombre); con `id` reemplaza la lista de ese mazo.

const common = { id: z.uuid().optional(), name: z.string().max(120).optional() };
const bodySchema = z.object({ ...common, source: z.literal("list"), text: z.string().min(1).max(30_000) });

function fail(code: LibraryErrorCode, message: string, status: number) {
  return NextResponse.json<LibraryFailure>({ ok: false, code, message }, { status });
}

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims) return fail("unauthorized", "Tu sesión expiró. Vuelve a entrar.", 401);

  const parsedBody = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) return fail("invalid_request", "Solicitud inválida.", 400);
  const body = parsedBody.data;

  // Al editar una lista no se adivina el comandante: la lista ya trae sus secciones.
  const resolved = await resolveDeck({ source: "list", text: body.text, guessCommander: !body.id });
  if (!resolved.ok) return fail(resolved.code, resolved.message, resolved.status);
  const deck = resolved.deck;
  const name = body.name?.trim() || undefined;

  const { data, error } = body.id
    ? await supabase.rpc("update_user_deck", {
        p_id: body.id,
        p_name: name ?? null,
        p_format: deck.format || null,
        p_source: deck.source,
        p_source_ref: deck.sourceRef,
        p_command_label: deck.command.join(", "),
        p_cards: deck.cards,
      })
    : await supabase.rpc("save_user_deck", {
        p_name: name ?? deck.name,
        p_format: deck.format,
        p_source: deck.source,
        p_source_ref: deck.sourceRef,
        p_command_label: deck.command.join(", "),
        p_cards: deck.cards,
      });

  if (error || !data) {
    if (isMissingMigration(error)) {
      return fail("missing_migration", "Los mazos guardados todavía no están activados en Supabase (falta la migración).", 503);
    }
    const code = error?.message.trim();
    if (code === "deck_not_found" || code === "deck_name_taken") return fail(code, describeError(error), 409);
    return fail("save_failed", describeError(error), 400);
  }

  return NextResponse.json<LibrarySaveSuccess>({
    ok: true,
    deck: { id: data, name: name ?? deck.name, main: deck.main, sideboard: deck.sideboard, command: deck.command },
    warnings: deck.warnings,
  });
}
