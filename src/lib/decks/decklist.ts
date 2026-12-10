import type { DeckBoard, DeckEntry, ParsedDeck } from "./types";

// Listas pegadas a mano (export de Moxfield, Arena o MTGO). Acepta:
//   Arena:  "1 Sol Ring (C21) 263", con secciones Commander / Deck / Sideboard
//   MTGO:   "4 Lightning Bolt", sideboard tras una línea en blanco o con "SB: "
//   Libre:  "1x Sol Ring"

const SECTION_HEADERS: [RegExp, DeckBoard | null][] = [
  [/^(commander|commanders|comandante|comandantes)$/i, "commander"],
  [/^(companion|compañero|companero)$/i, "companion"],
  [/^(deck|mainboard|main|mazo|principal)$/i, "main"],
  [/^(sideboard|banquillo|side)$/i, "sideboard"],
  [/^(maybeboard|considering|tokens?)$/i, null],
];

const LINE = /^(?:SB:\s*)?(\d{1,3})\s*x?\s+(.+?)\s*$/i;
const SET_SUFFIX = /\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([A-Za-z0-9★\-]+))?$/;

function cleanName(raw: string): { name: string; set: string | null; collectorNumber: string | null } {
  let name = raw
    .replace(/\s+\*[A-Z]+\*$/g, "") // *F*, *E* (acabado foil)
    .replace(/\s+#.*$/, "") // etiquetas de Moxfield
    .replace(/\s+\[[^\]]*\]$/, "") // [Categoría]
    .trim();
  let set: string | null = null;
  let collectorNumber: string | null = null;
  const match = name.match(SET_SUFFIX);
  if (match) {
    set = match[1].toLowerCase();
    collectorNumber = match[2] ?? null;
    name = name.slice(0, match.index).trim();
  }
  // Arena escribe las cartas de dos caras con " / ".
  name = name.replace(/\s+\/\s+(?!\/)/, " // ");
  return { name, set, collectorNumber };
}

export function parseDecklist(text: string): ParsedDeck {
  const lines = text.split(/\r?\n/);
  const hasHeaders = lines.some((line) => SECTION_HEADERS.some(([re]) => re.test(line.trim().replace(/:$/, ""))));
  const entries: DeckEntry[] = [];
  let board: DeckBoard | null = "main";
  let name = "";
  let seenCards = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "") {
      // MTGO: la línea en blanco separa main y sideboard.
      if (!hasHeaders && seenCards && board === "main") board = "sideboard";
      continue;
    }
    if (/^(about|\/\/)/i.test(line)) continue;
    const nameMatch = line.match(/^name\s+(.+)$/i);
    if (nameMatch && !LINE.test(line)) {
      name = nameMatch[1].trim();
      continue;
    }
    const header = SECTION_HEADERS.find(([re]) => re.test(line.replace(/:$/, "")));
    if (header) {
      board = header[1];
      continue;
    }

    const match = line.match(LINE);
    if (!match || board === null) continue;
    const qty = Number.parseInt(match[1], 10);
    if (qty < 1) continue;
    const cleaned = cleanName(match[2]);
    if (!cleaned.name) continue;
    entries.push({
      scryfallId: null,
      name: cleaned.name,
      set: cleaned.set,
      collectorNumber: cleaned.collectorNumber,
      qty: Math.min(qty, 250),
      board: /^SB:/i.test(line) ? "sideboard" : board,
    });
    seenCards = true;
  }

  return { name: name || "Lista pegada", format: "", entries };
}

/**
 * Si la lista no trae sección Commander, la primera carta del mazo es el
 * comandante (una copia). El resto se queda en el deck.
 */
export function withCommanderGuess(deck: ParsedDeck): { deck: ParsedDeck; inferred: boolean } {
  if (deck.entries.some((entry) => entry.board === "commander")) return { deck, inferred: false };
  const index = deck.entries.findIndex((entry) => entry.board === "main");
  if (index < 0) return { deck, inferred: false };
  const entries = deck.entries.map((entry) => ({ ...entry }));
  const first = entries[index];
  if (first.qty <= 1) {
    entries[index] = { ...first, qty: 1, board: "commander" };
  } else {
    entries[index] = { ...first, qty: first.qty - 1 };
    entries.splice(index, 0, { ...first, qty: 1, board: "commander" });
  }
  return { deck: { ...deck, entries }, inferred: true };
}

const SECTION_TITLES: Record<DeckBoard, string> = {
  commander: "Commander",
  companion: "Companion",
  main: "Deck",
  sideboard: "Sideboard",
};

/** Datos mínimos de una carta para escribirla en una lista. */
export interface ListCard {
  name: string;
  set?: string | null;
  collectorNumber?: string | null;
}

/**
 * Escribe un mazo guardado como lista (formato Arena, con secciones), para
 * editarlo y volver a importarlo con parseDecklist. Conserva la edición de
 * cada carta cuando se conoce; las que no tienen datos se omiten.
 */
export function deckToText(cards: { id: string; qty: number; board: DeckBoard }[], info: Map<string, ListCard>): string {
  const sections: string[] = [];
  for (const board of ["commander", "companion", "main", "sideboard"] as const) {
    const lines = cards.flatMap((card) => {
      const data = card.board === board ? info.get(card.id) : undefined;
      if (!data) return [];
      const set = data.set && /^[A-Za-z0-9]{2,6}$/.test(data.set) ? data.set.toUpperCase() : null;
      const number = set && data.collectorNumber && /^[A-Za-z0-9★-]+$/.test(data.collectorNumber) ? data.collectorNumber : null;
      return [`${card.qty} ${data.name}${set ? ` (${set})${number ? ` ${number}` : ""}` : ""}`];
    });
    if (lines.length > 0) sections.push([SECTION_TITLES[board], ...lines].join("\n"));
  }
  return sections.join("\n\n");
}
