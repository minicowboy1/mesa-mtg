import { afterEach, describe, expect, it, vi } from "vitest";
import { COLLECTION_BATCH, fetchCollection, normalizeCard, withSpanishNames } from "./scryfall";

afterEach(() => vi.unstubAllGlobals());

const raw = (id: string) => ({
  id,
  oracle_id: `oracle-${id}`,
  name: `Card ${id}`,
  type_line: "Artifact",
  mana_cost: "{1}",
  set: "c21",
  collector_number: "1",
  image_uris: { small: "s", normal: "n", large: "l", png: "p" },
});

describe("fetchCollection", () => {
  it("pide en lotes de 75 como máximo, con User-Agent propio", async () => {
    const calls: { size: number; ua: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { identifiers } = JSON.parse(String(init.body)) as { identifiers: { id: string }[] };
        calls.push({ size: identifiers.length, ua: new Headers(init.headers).get("User-Agent") });
        return new Response(JSON.stringify({ data: identifiers.map((i) => raw(i.id)), not_found: [] }));
      }),
    );
    const ids = Array.from({ length: 160 }, (_, i) => ({ id: `id-${i}` }));
    const { cards } = await fetchCollection(ids);
    expect(cards).toHaveLength(160);
    expect(calls.map((c) => c.size)).toEqual([COLLECTION_BATCH, COLLECTION_BATCH, 10]);
    expect(calls.every((c) => c.ua?.startsWith("MesaMTG/"))).toBe(true);
  });
});

describe("normalizeCard y nombres en español", () => {
  it("cartas de dos caras guardan imagen por cara", () => {
    const card = normalizeCard({
      id: "dfc",
      name: "Delver of Secrets // Insectile Aberration",
      layout: "transform",
      card_faces: [
        { name: "Delver of Secrets", type_line: "Creature", oracle_id: "o-dfc", image_uris: { small: "a", normal: "b", large: "c" } },
        { name: "Insectile Aberration", type_line: "Creature", image_uris: { small: "d", normal: "e", large: "f" } },
      ],
    });
    expect(card.oracleId).toBe("o-dfc");
    expect(card.image).toBeNull();
    expect(card.faces.map((f) => f.image?.normal)).toEqual(["b", "e"]);

    const es = withSpanishNames(card, new Map([["o-dfc", { name: null, faces: ["Descubridor de secretos", "Aberración insectoide"] }]]));
    expect(es.faces.map((f) => f.nameEs)).toEqual(["Descubridor de secretos", "Aberración insectoide"]);
    expect(es.nameEs).toBe("Descubridor de secretos // Aberración insectoide");
    expect(es.esChecked).toBe(true);
  });

  it("sin impresión en español queda en inglés pero marcada como revisada", () => {
    const card = withSpanishNames(normalizeCard(raw("x")), new Map());
    expect(card.nameEs).toBeNull();
    expect(card.esChecked).toBe(true);
  });
});
