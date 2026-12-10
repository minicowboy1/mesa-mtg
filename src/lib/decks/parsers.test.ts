import { describe, expect, it } from "vitest";
import { deckToText, parseDecklist, withCommanderGuess } from "./decklist";

const SOL = "4cbc6901-6a4a-4d0a-83ea-7eefa3b35021";
const ATRAXA = "d0d33d52-3d28-4635-b985-51e126289259";

describe("parseDecklist", () => {
  it("formato Arena con secciones", () => {
    const deck = parseDecklist(`About
Name Mi mazo

Commander
1 Atraxa, Praetors' Voice (2X2) 190

Deck
1 Sol Ring (C21) 263
1x Command Tower
1 Delver of Secrets / Insectile Aberration (MID) 47 *F*

Sideboard
2 Duress`);
    expect(deck.name).toBe("Mi mazo");
    expect(deck.entries.map((e) => [e.qty, e.name, e.set, e.collectorNumber, e.board])).toEqual([
      [1, "Atraxa, Praetors' Voice", "2x2", "190", "commander"],
      [1, "Sol Ring", "c21", "263", "main"],
      [1, "Command Tower", null, null, "main"],
      [1, "Delver of Secrets // Insectile Aberration", "mid", "47", "main"],
      [2, "Duress", null, null, "sideboard"],
    ]);
  });

  it("formato MTGO: la línea en blanco separa el sideboard", () => {
    const deck = parseDecklist("4 Lightning Bolt\n20 Mountain\n\n2 Smash to Smithereens\nSB: 1 Pyroblast");
    expect(deck.entries.map((e) => [e.name, e.board])).toEqual([
      ["Lightning Bolt", "main"],
      ["Mountain", "main"],
      ["Smash to Smithereens", "sideboard"],
      ["Pyroblast", "sideboard"],
    ]);
  });

  it("sin sección Commander, la primera carta es el comandante", () => {
    const guessed = withCommanderGuess(parseDecklist("1 Atraxa, Praetors' Voice\n1 Sol Ring\n4 Lightning Bolt"));
    expect(guessed.inferred).toBe(true);
    expect(guessed.deck.entries.map((e) => [e.name, e.board, e.qty])).toEqual([
      ["Atraxa, Praetors' Voice", "commander", 1],
      ["Sol Ring", "main", 1],
      ["Lightning Bolt", "main", 4],
    ]);
  });

  it("si la primera línea trae varias copias, solo una pasa al mando", () => {
    const guessed = withCommanderGuess(parseDecklist("4 Lightning Bolt\n20 Mountain"));
    expect(guessed.deck.entries.map((e) => [e.name, e.board, e.qty])).toEqual([
      ["Lightning Bolt", "commander", 1],
      ["Lightning Bolt", "main", 3],
      ["Mountain", "main", 20],
    ]);
  });

  it("respeta una sección Commander escrita", () => {
    const guessed = withCommanderGuess(parseDecklist("Commander\n1 Atraxa, Praetors' Voice\n\nDeck\n1 Sol Ring"));
    expect(guessed.inferred).toBe(false);
    expect(guessed.deck.entries.map((e) => [e.name, e.board])).toEqual([
      ["Atraxa, Praetors' Voice", "commander"],
      ["Sol Ring", "main"],
    ]);
  });
});

describe("deckToText", () => {
  it("escribe secciones que parseDecklist vuelve a leer igual", () => {
    const info = new Map([
      [ATRAXA, { name: "Atraxa, Praetors' Voice", set: "c16", collectorNumber: "28" }],
      [SOL, { name: "Sol Ring", set: "c21", collectorNumber: "263" }],
      ["x", { name: "Delver of Secrets // Insectile Aberration", set: null, collectorNumber: null }],
    ]);
    const text = deckToText(
      [
        { id: SOL, qty: 1, board: "main" },
        { id: ATRAXA, qty: 1, board: "commander" },
        { id: "x", qty: 2, board: "sideboard" },
        { id: "sin-datos", qty: 1, board: "main" },
      ],
      info,
    );
    expect(text).toBe(
      "Commander\n1 Atraxa, Praetors' Voice (C16) 28\n\nDeck\n1 Sol Ring (C21) 263\n\nSideboard\n2 Delver of Secrets // Insectile Aberration",
    );
    const parsed = parseDecklist(text);
    expect(parsed.entries.map((e) => [e.name, e.set, e.collectorNumber, e.qty, e.board])).toEqual([
      ["Atraxa, Praetors' Voice", "c16", "28", 1, "commander"],
      ["Sol Ring", "c21", "263", 1, "main"],
      ["Delver of Secrets // Insectile Aberration", null, null, 2, "sideboard"],
    ]);
  });
});
