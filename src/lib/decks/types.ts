export const DECK_BOARDS = ["main", "sideboard", "commander", "companion"] as const;
export type DeckBoard = (typeof DECK_BOARDS)[number];

/** Una línea del mazo antes de resolverla contra Scryfall. */
export interface DeckEntry {
  /** Si viene (Moxfield casi siempre lo trae), no se resuelve por nombre. */
  scryfallId: string | null;
  name: string;
  set: string | null;
  collectorNumber: string | null;
  qty: number;
  board: DeckBoard;
}

export interface ParsedDeck {
  name: string;
  format: string;
  entries: DeckEntry[];
}

/** Forma guardada en decks.cards (y validada por public.save_deck). */
export type StoredDeckCard = {
  id: string;
  qty: number;
  board: DeckBoard;
};
