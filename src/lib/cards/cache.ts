import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { DeckEntry } from "@/lib/decks/types";
import { fetchCollection, fetchSpanishNames, withSpanishNames, type CollectionIdentifier } from "./scryfall";
import { cardInfoSchema, type CardInfo } from "./types";

type Admin = SupabaseClient<Database>;

const FRESH_MS = 24 * 60 * 60 * 1000;
const READ_CHUNK = 200;

/**
 * Devuelve los datos de las cartas pedidas por scryfall_id: usa la caché si tiene
 * menos de 24 h; si no, pide a Scryfall (/cards/collection) y guarda el resultado.
 * `prefetched` evita volver a pedir cartas que ya se resolvieron por nombre.
 */
export async function ensureCards(
  admin: Admin,
  ids: string[],
  prefetched: Map<string, CardInfo> = new Map(),
): Promise<Map<string, CardInfo>> {
  const wanted = [...new Set(ids)];
  const result = new Map<string, CardInfo>();
  const stale = new Map<string, CardInfo>();

  for (let i = 0; i < wanted.length; i += READ_CHUNK) {
    const { data, error } = await admin
      .from("scryfall_cache")
      .select("id, data, fetched_at")
      .in("id", wanted.slice(i, i + READ_CHUNK));
    if (error) throw new Error(`No se pudo leer la caché de cartas: ${error.message}`);
    for (const row of data) {
      const parsed = cardInfoSchema.safeParse(row.data);
      if (!parsed.success) continue;
      if (Date.now() - new Date(row.fetched_at).getTime() < FRESH_MS) result.set(row.id, parsed.data);
      else stale.set(row.id, parsed.data);
    }
  }

  const toFetch = wanted.filter((id) => !result.has(id) && !prefetched.has(id));
  const fetched = new Map(prefetched);
  if (toFetch.length > 0) {
    const { cards } = await fetchCollection(toFetch.map((id) => ({ id })));
    for (const card of cards) fetched.set(card.id, card);
  }
  if (fetched.size === 0) return result;

  // Nombres en español: se reutilizan los ya conocidos; solo se busca lo nuevo.
  const needEs: CardInfo[] = [];
  for (const [id, card] of fetched) {
    const old = stale.get(id);
    if (old?.esChecked) fetched.set(id, { ...card, nameEs: old.nameEs, faces: card.faces.map((f, i) => ({ ...f, nameEs: old.faces[i]?.nameEs ?? null })), esChecked: true });
    else needEs.push(card);
  }
  if (needEs.length > 0) {
    const names = await fetchSpanishNames(needEs.flatMap((c) => (c.oracleId ? [c.oracleId] : [])));
    for (const card of needEs) fetched.set(card.id, withSpanishNames(card, names));
  }

  const now = new Date().toISOString();
  const rows = [...fetched.values()].map((card) => ({ id: card.id, data: card, fetched_at: now }));
  for (let i = 0; i < rows.length; i += READ_CHUNK) {
    const { error } = await admin.from("scryfall_cache").upsert(rows.slice(i, i + READ_CHUNK));
    if (error) throw new Error(`No se pudo guardar la caché de cartas: ${error.message}`);
  }
  for (const [id, card] of fetched) result.set(id, card);
  return result;
}

function identifierFor(entry: DeckEntry): CollectionIdentifier {
  if (entry.set && entry.collectorNumber) return { set: entry.set, collector_number: entry.collectorNumber };
  if (entry.set) return { name: entry.name, set: entry.set };
  return { name: entry.name };
}

function sameName(card: CardInfo, name: string): boolean {
  const wanted = name.toLowerCase();
  const full = card.name.toLowerCase();
  return full === wanted || full.split(" // ")[0] === wanted || card.faces.some((f) => f.name.toLowerCase() === wanted);
}

function matches(card: CardInfo, id: CollectionIdentifier): boolean {
  if ("collector_number" in id) return card.set === id.set && card.collectorNumber === id.collector_number;
  if ("set" in id) return card.set === id.set && sameName(card, id.name);
  if ("name" in id) return sameName(card, id.name);
  return card.id === id.id;
}

/**
 * Resuelve contra Scryfall las entradas que no traen scryfall_id (listas pegadas).
 * Si no aparece con edición/número, reintenta solo por nombre.
 */
export async function resolveByName(
  entries: DeckEntry[],
): Promise<{ resolved: Map<DeckEntry, CardInfo>; notFound: string[] }> {
  const resolved = new Map<DeckEntry, CardInfo>();
  let pending = entries.filter((e) => !e.scryfallId);

  for (const relaxed of [false, true]) {
    if (pending.length === 0) break;
    const identifiers = pending.map((e) => (relaxed ? { name: e.name } : identifierFor(e)));
    const unique = [...new Map(identifiers.map((id) => [JSON.stringify(id), id])).values()];
    const { cards } = await fetchCollection(unique);
    pending = pending.filter((entry, i) => {
      const card = cards.find((c) => matches(c, identifiers[i]));
      if (card) resolved.set(entry, card);
      return !card;
    });
  }

  return { resolved, notFound: [...new Set(pending.map((e) => e.name))] };
}
