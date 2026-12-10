import "server-only";

import { ensureCards, resolveByName } from "@/lib/cards/cache";
import { ScryfallError } from "@/lib/cards/scryfall";
import { displayName, type CardInfo } from "@/lib/cards/types";
import { MissingServiceKeyError, createSupabaseAdminClient } from "@/lib/supabase/admin";
import { parseDecklist, withCommanderGuess } from "./decklist";
import type { ImportErrorCode } from "./import-types";
import type { DeckBoard, ParsedDeck, StoredDeckCard } from "./types";

// Lee una lista pegada (export de Moxfield, Arena o MTGO) y la resuelve contra
// Scryfall. Lo usan la importación a una sala y «Mis mazos». Scryfall solo se
// llama desde el servidor.

/** guessCommander (por defecto sí): sin sección Commander, la primera carta es el comandante. */
export type DeckInput = { source: "list"; text: string; guessCommander?: boolean };

export interface ResolvedDeck {
  name: string;
  format: string;
  source: "moxfield" | "list";
  sourceRef: string;
  cards: StoredDeckCard[];
  /** Comandante y compañero, para mostrar. */
  command: string[];
  main: number;
  sideboard: number;
  commanderCount: number;
  warnings: string[];
}

export type ResolveResult =
  | { ok: true; deck: ResolvedDeck }
  | { ok: false; code: ImportErrorCode; message: string; status: number };

const MAX_ENTRIES = 400;

function fail(code: ImportErrorCode, message: string, status: number): ResolveResult {
  return { ok: false, code, message, status };
}

export async function resolveDeck(input: DeckInput): Promise<ResolveResult> {
  let deck: ParsedDeck;
  const sourceRef = "";
  let inferredCommander = false;
  const parsed = parseDecklist(input.text);
  if (input.guessCommander === false) deck = parsed;
  else {
    const guessed = withCommanderGuess(parsed);
    deck = guessed.deck;
    inferredCommander = guessed.inferred;
  }

  if (deck.entries.length === 0) return fail("empty_deck", "El mazo no tiene cartas reconocibles.", 422);
  // Mismo tope que public.save_deck, antes de gastar pedidos a Scryfall.
  if (deck.entries.length > MAX_ENTRIES) return fail("deck_too_large", `El mazo tiene más de ${MAX_ENTRIES} líneas.`, 422);

  let cards: Map<string, CardInfo>;
  const warnings: string[] = [];
  try {
    const admin = createSupabaseAdminClient();
    const byName = await resolveByName(deck.entries);
    if (byName.notFound.length > 0) {
      warnings.push(`Scryfall no encontró: ${byName.notFound.slice(0, 12).join(", ")}${byName.notFound.length > 12 ? "…" : ""}`);
    }
    const prefetched = new Map<string, CardInfo>();
    for (const [entry, card] of byName.resolved) {
      entry.scryfallId = card.id;
      prefetched.set(card.id, card);
    }
    cards = await ensureCards(
      admin,
      deck.entries.flatMap((e) => (e.scryfallId ? [e.scryfallId] : [])),
      prefetched,
    );
  } catch (error) {
    if (error instanceof MissingServiceKeyError) return fail("server_config", error.message, 500);
    if (error instanceof ScryfallError) return fail("scryfall_unavailable", "Scryfall no respondió. Reintenta en un rato.", 502);
    throw error;
  }

  // Agrupa por (carta, zona). Las que Scryfall no reconoce se descartan con aviso.
  const grouped = new Map<string, StoredDeckCard>();
  const unknown = new Set<string>();
  for (const entry of deck.entries) {
    if (!entry.scryfallId) continue;
    if (!cards.has(entry.scryfallId)) {
      unknown.add(entry.name);
      continue;
    }
    const key = `${entry.scryfallId}|${entry.board}`;
    const current = grouped.get(key);
    if (current) current.qty = Math.min(250, current.qty + entry.qty);
    else grouped.set(key, { id: entry.scryfallId, qty: entry.qty, board: entry.board });
  }
  if (unknown.size > 0) warnings.push(`Sin datos en Scryfall: ${[...unknown].slice(0, 12).join(", ")}`);

  const stored = [...grouped.values()];
  if (stored.length === 0) return fail("empty_deck", "Ninguna carta del mazo se pudo reconocer en Scryfall.", 422);

  const count = (board: DeckBoard) => stored.filter((c) => c.board === board).reduce((n, c) => n + c.qty, 0);
  const command = stored
    .filter((c) => c.board === "commander" || c.board === "companion")
    .map((c) => displayName(cards.get(c.id)!));

  let name = deck.name;
  if (inferredCommander && command[0]) {
    if (name === "Lista pegada") name = command[0];
    warnings.push(
      `«${command[0]}» es el comandante porque iba primero. Si no lo es, sepáralo con las secciones Commander y Deck.`,
    );
  }

  return {
    ok: true,
    deck: {
      name,
      format: deck.format,
      source: input.source,
      sourceRef,
      cards: stored,
      command,
      main: count("main"),
      sideboard: count("sideboard"),
      commanderCount: count("commander"),
      warnings,
    },
  };
}
