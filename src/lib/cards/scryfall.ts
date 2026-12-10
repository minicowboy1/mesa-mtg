import "server-only";

import { z } from "zod";
import type { CardFace, CardImages, CardInfo } from "./types";

// Cliente mínimo de Scryfall. Reglas de uso: User-Agent propio, Accept JSON,
// /cards/collection en lotes de 75 y pausa entre peticiones.
// https://scryfall.com/docs/api

/** Solo para pruebas locales (servidor falso); en producción no se define. */
const API_BASE = process.env.SCRYFALL_API_BASE ?? "https://api.scryfall.com";
const HEADERS = {
  "User-Agent": "MesaMTG/0.2 (mesa privada entre amigos; https://github.com/minicowboy1/mesa-mtg)",
  Accept: "application/json",
};
export const COLLECTION_BATCH = 75;
const MIN_GAP_MS = 150;
const SEARCH_GAP_MS = 500;
const ES_QUERY_BATCH = 30;

let queue: Promise<void> = Promise.resolve();
let lastRequest = 0;

/** Serializa las peticiones de este proceso con una pausa mínima entre ellas. */
function throttled<T>(gapMs: number, run: () => Promise<T>): Promise<T> {
  const result = queue.then(async () => {
    const wait = lastRequest + gapMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequest = Date.now();
    return run();
  });
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

const imageUrisSchema = z
  .object({ small: z.string(), normal: z.string(), large: z.string() })
  .loose();

const rawFaceSchema = z
  .object({
    name: z.string(),
    printed_name: z.string().optional(),
    type_line: z.string().optional(),
    mana_cost: z.string().optional(),
    image_uris: imageUrisSchema.optional(),
    oracle_id: z.string().optional(),
  })
  .loose();

const rawCardSchema = z
  .object({
    id: z.string(),
    oracle_id: z.string().optional(),
    name: z.string(),
    printed_name: z.string().optional(),
    lang: z.string().optional(),
    layout: z.string().optional(),
    type_line: z.string().optional(),
    mana_cost: z.string().optional(),
    set: z.string().optional(),
    collector_number: z.string().optional(),
    image_uris: imageUrisSchema.optional(),
    card_faces: z.array(rawFaceSchema).optional(),
  })
  .loose();

type RawCard = z.infer<typeof rawCardSchema>;

function images(uris: z.infer<typeof imageUrisSchema> | undefined): CardImages | null {
  return uris ? { small: uris.small, normal: uris.normal, large: uris.large } : null;
}

export function normalizeCard(raw: RawCard): CardInfo {
  const faces: CardFace[] = (raw.card_faces ?? []).map((face) => ({
    name: face.name,
    nameEs: null,
    typeLine: face.type_line ?? "",
    manaCost: face.mana_cost ?? "",
    image: images(face.image_uris),
  }));
  return {
    id: raw.id,
    oracleId: raw.oracle_id ?? raw.card_faces?.[0]?.oracle_id ?? null,
    name: raw.name,
    nameEs: null,
    typeLine: raw.type_line ?? faces.map((f) => f.typeLine).join(" // "),
    manaCost: raw.mana_cost ?? faces.map((f) => f.manaCost).join(" // "),
    layout: raw.layout ?? "normal",
    set: raw.set ?? "",
    collectorNumber: raw.collector_number ?? "",
    image: images(raw.image_uris),
    faces,
    esChecked: false,
  };
}

export type CollectionIdentifier =
  | { id: string }
  | { name: string }
  | { name: string; set: string }
  | { set: string; collector_number: string };

const collectionResponse = z.object({
  data: z.array(z.unknown()),
  not_found: z.array(z.record(z.string(), z.unknown())).optional(),
});

export class ScryfallError extends Error {}

/** POST /cards/collection en lotes de 75. Devuelve las cartas encontradas y los identificadores que no. */
export async function fetchCollection(
  identifiers: CollectionIdentifier[],
): Promise<{ cards: CardInfo[]; notFound: Record<string, unknown>[] }> {
  const cards: CardInfo[] = [];
  const notFound: Record<string, unknown>[] = [];
  for (let i = 0; i < identifiers.length; i += COLLECTION_BATCH) {
    const batch = identifiers.slice(i, i + COLLECTION_BATCH);
    const response = await throttled(MIN_GAP_MS, () =>
      fetch(`${API_BASE}/cards/collection`, {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ identifiers: batch }),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      }),
    );
    if (!response.ok) throw new ScryfallError(`Scryfall respondió ${response.status}`);
    const body = collectionResponse.parse(await response.json());
    for (const raw of body.data) {
      const parsed = rawCardSchema.safeParse(raw);
      if (parsed.success) cards.push(normalizeCard(parsed.data));
    }
    notFound.push(...(body.not_found ?? []));
  }
  return { cards, notFound };
}

const searchResponse = z.object({
  data: z.array(z.unknown()),
  has_more: z.boolean().optional(),
  next_page: z.string().optional(),
});

/**
 * Nombres impresos en español por oracle_id, buscando `lang:es` en lotes.
 * Si Scryfall falla, devuelve lo que tenga: los nombres quedan en inglés.
 */
export async function fetchSpanishNames(
  oracleIds: string[],
): Promise<Map<string, { name: string | null; faces: (string | null)[] }>> {
  const result = new Map<string, { name: string | null; faces: (string | null)[] }>();
  const unique = [...new Set(oracleIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));

  for (let i = 0; i < unique.length; i += ES_QUERY_BATCH) {
    const batch = unique.slice(i, i + ES_QUERY_BATCH);
    const query = `lang:es (${batch.map((id) => `oracleid:${id}`).join(" or ")})`;
    let url: string | undefined =
      `${API_BASE}/cards/search?` + new URLSearchParams({ q: query, unique: "cards", include_multilingual: "true" });
    try {
      while (url) {
        const target: string = url;
        const response = await throttled(SEARCH_GAP_MS, () =>
          fetch(target, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(20_000) }),
        );
        if (response.status === 404) break; // sin resultados
        if (!response.ok) throw new ScryfallError(`Scryfall respondió ${response.status}`);
        const body = searchResponse.parse(await response.json());
        for (const raw of body.data) {
          const parsed = rawCardSchema.safeParse(raw);
          if (!parsed.success || parsed.data.lang !== "es") continue;
          const card = parsed.data;
          const oracleId = card.oracle_id ?? card.card_faces?.[0]?.oracle_id;
          if (!oracleId) continue;
          result.set(oracleId, {
            name: card.printed_name ?? null,
            faces: (card.card_faces ?? []).map((f) => f.printed_name ?? null),
          });
        }
        url = body.has_more ? body.next_page : undefined;
      }
    } catch {
      // Sin nombres en español para este lote; no bloquea la importación.
    }
  }
  return result;
}

/** Aplica los nombres en español a una carta normalizada. */
export function withSpanishNames(
  card: CardInfo,
  names: Map<string, { name: string | null; faces: (string | null)[] }>,
): CardInfo {
  const es = card.oracleId ? names.get(card.oracleId) : undefined;
  if (!es) return { ...card, esChecked: true };
  const faces = card.faces.map((face, i) => ({ ...face, nameEs: es.faces[i] ?? null }));
  const joined = faces.length > 1 && faces.every((f) => f.nameEs) ? faces.map((f) => f.nameEs).join(" // ") : null;
  return { ...card, nameEs: es.name ?? joined, faces, esChecked: true };
}

/** Busca fichas (t:token) en Scryfall. Devuelve la primera página, normalizada. */
export async function searchTokens(query: string): Promise<CardInfo[]> {
  const q = `t:token ${query.replace(/[()]/g, " ").trim()}`.slice(0, 200);
  const url = `${API_BASE}/cards/search?` + new URLSearchParams({ q, unique: "art", include_extras: "true", order: "name" });
  const response = await throttled(SEARCH_GAP_MS, () =>
    fetch(url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(20_000) }),
  );
  if (response.status === 404) return [];
  if (!response.ok) throw new ScryfallError(`Scryfall respondió ${response.status}`);
  const body = searchResponse.parse(await response.json());
  return body.data.flatMap((raw) => {
    const parsed = rawCardSchema.safeParse(raw);
    return parsed.success ? [{ ...normalizeCard(parsed.data), esChecked: true }] : [];
  });
}

export interface HeroCard {
  name: string;
  image: string;
}

/**
 * Cartas para la portada: los comandantes más jugados según EDHREC (una página
 * de Scryfall). Solo las de una cara con imagen, para ponerlas en la escena 3D.
 */
export async function searchHeroCards(): Promise<HeroCard[]> {
  const url =
    `${API_BASE}/cards/search?` + new URLSearchParams({ q: "is:commander game:paper -is:dfc", order: "edhrec" });
  const response = await throttled(SEARCH_GAP_MS, () =>
    fetch(url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(20_000) }),
  );
  if (!response.ok) throw new ScryfallError(`Scryfall respondió ${response.status}`);
  const body = searchResponse.parse(await response.json());
  return body.data.flatMap((raw) => {
    const parsed = rawCardSchema.safeParse(raw);
    const image = parsed.success ? parsed.data.image_uris?.normal : undefined;
    return parsed.success && image ? [{ name: parsed.data.name, image }] : [];
  });
}
