import { describe, expect, it } from "vitest";
import type { EventRow } from "./events";
import { reduceEvents } from "./reducer";
import { initialGameState, type GameState } from "./state";
import { lastUndoable } from "./undo";

const ANA = "11111111-1111-4111-8111-111111111111";
const LUIS = "22222222-2222-4222-8222-222222222222";
const EVA = "33333333-3333-4333-8333-333333333333";
const SOL_RING = "aaaaaaaa-0000-4000-8000-000000000001";
const ATRAXA = "aaaaaaaa-0000-4000-8000-000000000002";

class Log {
  rows: EventRow[] = [];
  push(user: string | null, type: string, payload: unknown): this {
    this.rows.push({ seq: this.rows.length + 1, user_id: user, type, payload, created_at: "2026-10-10T12:00:00Z" });
    return this;
  }
  state(): GameState {
    return reduceEvents(initialGameState(), this.rows);
  }
}

function table(): Log {
  return new Log()
    .push(ANA, "room.created", { hostId: ANA, format: "commander", settings: { startingLife: 40 }, rulesNote: "" })
    .push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null })
    .push(LUIS, "seat.joined", { seatIndex: 1, teamIndex: null })
    .push(ANA, "deck.loaded", {
      userId: ANA,
      deckName: "Atraxa",
      format: "commander",
      library: 99,
      sideboard: 2,
      command: [{ id: "c-atraxa", scryfallId: ATRAXA }],
    });
}

/** Con la partida empezada: girar, contadores y fichas solo valen jugando. */
function playing(): Log {
  return table().push(ANA, "game.started", {
    format: "commander",
    settings: { startingLife: 40 },
    seats: [
      { userId: ANA, seatIndex: 0, teamIndex: null },
      { userId: LUIS, seatIndex: 1, teamIndex: null },
    ],
    decks: [
      { userId: ANA, deckName: "Atraxa", library: 99, sideboard: 2, command: [{ id: "c-atraxa", scryfallId: ATRAXA }] },
      { userId: LUIS, deckName: null, library: 0, sideboard: 0, command: [] },
    ],
  });
}

describe("cartas", () => {
  it("cargar mazo arma biblioteca, sideboard y zona de mando", () => {
    const zones = table().state().zones[ANA];
    expect(zones).toMatchObject({ deckName: "Atraxa", library: 99, hand: 0, sideboard: 2 });
    expect(zones.command).toEqual([
      { id: "c-atraxa", ownerId: ANA, scryfallId: ATRAXA, faceDown: false, tapped: false, face: 0 },
    ]);
    expect(table().state().zones[LUIS].library).toBe(0);
  });

  it("robar mueve conteos y el log no revela cartas", () => {
    const state = table().push(ANA, "cards.drawn", { count: 7 }).state();
    expect(state.zones[ANA]).toMatchObject({ library: 92, hand: 7 });
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " robó 7 cartas"]);
  });

  it("jugar desde la mano revela la carta al llegar al campo", () => {
    const state = table()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING })
      .state();
    expect(state.zones[ANA].hand).toBe(0);
    expect(state.zones[ANA].battlefield.map((c) => c.scryfallId)).toEqual([SOL_RING]);
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " jugó ", { card: SOL_RING }]);
  });

  it("boca abajo no revela identidad", () => {
    const state = table()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: true, scryfallId: null })
      .state();
    expect(state.zones[ANA].battlefield[0]).toMatchObject({ faceDown: true, scryfallId: null });
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " jugó una carta boca abajo"]);
  });

  it("girar solo funciona con cartas propias en el campo", () => {
    const base = playing()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING });
    const state = base
      .push(LUIS, "card.tapped", { cardId: "x1", tapped: true }) // no es suya
      .state();
    expect(state.zones[ANA].battlefield[0].tapped).toBe(false);
    const tapped = base.push(ANA, "card.tapped", { cardId: "x1", tapped: true }).state();
    expect(tapped.zones[ANA].battlefield[0].tapped).toBe(true);
    const untapped = base.push(ANA, "cards.untapped_all", {}).state();
    expect(untapped.zones[ANA].battlefield[0].tapped).toBe(false);
  });

  it("del campo al cementerio nombra la carta y la deja visible", () => {
    const state = table()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING })
      .push(ANA, "card.moved", { cardId: "x1", from: "battlefield", to: "graveyard", place: null, faceDown: false, scryfallId: SOL_RING })
      .state();
    expect(state.zones[ANA].battlefield).toEqual([]);
    expect(state.zones[ANA].graveyard.map((c) => c.id)).toEqual(["x1"]);
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " movió ", { card: SOL_RING }, " del campo al cementerio"]);
  });

  it("devolver del campo a la mano nombra la carta conocida aunque el evento no la traiga", () => {
    const state = table()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING })
      .push(ANA, "card.moved", { cardId: "x1", from: "battlefield", to: "hand", place: null, faceDown: false, scryfallId: null })
      .state();
    expect(state.zones[ANA]).toMatchObject({ hand: 1, battlefield: [] });
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " movió ", { card: SOL_RING }, " del campo a la mano"]);
  });

  it("mulligan devuelve la mano y roba de nuevo", () => {
    const state = table().push(ANA, "cards.drawn", { count: 7 }).push(ANA, "mulligan.taken", { returned: 7, drawn: 7 }).state();
    expect(state.zones[ANA]).toMatchObject({ hand: 7, library: 92 });
  });

  it("empezar la partida reparte desde los mazos y vacía a quien no tiene", () => {
    const state = table()
      .push(ANA, "cards.drawn", { count: 7 })
      .push(ANA, "game.started", {
        format: "commander",
        settings: { startingLife: 40 },
        seats: [
          { userId: ANA, seatIndex: 0, teamIndex: null },
          { userId: LUIS, seatIndex: 1, teamIndex: null },
        ],
        decks: [
          { userId: ANA, deckName: "Atraxa", library: 99, sideboard: 2, command: [{ id: "c2", scryfallId: ATRAXA }] },
          { userId: LUIS, deckName: null, library: 0, sideboard: 0, command: [] },
        ],
      })
      .state();
    expect(state.zones[ANA]).toMatchObject({ library: 99, hand: 0 });
    expect(state.zones[ANA].command[0].id).toBe("c2");
    expect(state.zones[LUIS].library).toBe(0);
  });

  it("levantarse quita sus cartas de la mesa", () => {
    const state = table().push(ANA, "seat.left", {}).state();
    expect(state.zones[ANA]).toBeUndefined();
  });

  it("voltear boca abajo oculta la identidad para todos", () => {
    const state = table()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING })
      .push(ANA, "card.flipped", { cardId: "x1", faceDown: true, scryfallId: null })
      .state();
    expect(state.zones[ANA].battlefield[0]).toMatchObject({ faceDown: true, scryfallId: null });
  });

  it("los contadores se acumulan en la carta y no bajan de cero", () => {
    const state = playing()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING })
      .push(ANA, "card.counter", { cardId: "x1", kind: "plus", delta: 1 })
      .push(ANA, "card.counter", { cardId: "x1", kind: "plus", delta: 1 })
      .push(ANA, "card.counter", { cardId: "x1", kind: "plus", delta: -1 })
      .push(ANA, "card.counter", { cardId: "x1", kind: "loyalty", delta: 4 })
      .state();
    expect(state.zones[ANA].battlefield[0].counters).toEqual({ plus: 1, loyalty: 4 });
  });

  it("el tapete es una imagen https y se puede quitar", () => {
    const on = table().push(ANA, "playmat.set", { url: "https://example.com/mat.jpg" }).state();
    expect(on.players[ANA].playmat).toBe("https://example.com/mat.jpg");
    const off = table()
      .push(ANA, "playmat.set", { url: "https://example.com/mat.jpg" })
      .push(ANA, "playmat.set", { url: null })
      .state();
    expect(off.players[ANA].playmat).toBeUndefined();
  });
});

describe("fichas y tapete", () => {
  const soldier = {
    id: "t-1",
    scryfallId: null,
    name: "Soldado",
    kind: "creature",
    power: "1",
    toughness: "1",
    colors: ["W"],
    notes: "",
  };

  it("crear fichas las pone en el campo del autor y se pueden girar y quitar", () => {
    const base = playing().push(ANA, "token.created", { tokens: [soldier, { ...soldier, id: "t-2" }] });
    const created = base.state();
    expect(created.zones[ANA].battlefield.map((c) => [c.id, c.token?.name])).toEqual([
      ["t-1", "Soldado"],
      ["t-2", "Soldado"],
    ]);
    expect(created.log.at(-1)?.parts).toEqual([{ player: ANA }, " creó 2 fichas ", "Soldado 1/1"]);
    const tapped = base.push(ANA, "card.tapped", { cardId: "t-1", tapped: true }).state();
    expect(tapped.zones[ANA].battlefield[0].tapped).toBe(true);
    expect(tapped.log.at(-1)?.parts).toEqual([{ player: ANA }, " giró ", "la ficha Soldado"]);
    const removed = base.push(LUIS, "token.removed", { cardId: "t-1" }).push(ANA, "token.removed", { cardId: "t-2" }).state();
    expect(removed.zones[ANA].battlefield.map((c) => c.id)).toEqual(["t-1"]);
  });

  it("ids repetidos no duplican fichas y una carta real no se puede quitar como ficha", () => {
    const state = playing()
      .push(ANA, "token.created", { tokens: [soldier] })
      .push(ANA, "token.created", { tokens: [soldier] })
      .push(ANA, "token.removed", { cardId: "c-atraxa" })
      .state();
    expect(state.zones[ANA].battlefield).toHaveLength(1);
    expect(state.zones[ANA].command).toHaveLength(1);
  });

  it("copiar una carta del campo de otro crea una ficha igual en mi campo", () => {
    const dragon = { ...soldier, id: "t-dragon", scryfallId: ATRAXA, name: "Dragón", face: 1 };
    const state = playing()
      .push(ANA, "token.created", { tokens: [dragon] })
      .push(LUIS, "token.created", { tokens: [{ ...dragon, id: "t-copia" }], copyOf: "t-dragon" })
      .state();
    expect(state.zones[ANA].battlefield.map((c) => c.id)).toEqual(["t-dragon"]);
    const copy = state.zones[LUIS].battlefield[0];
    expect([copy.id, copy.ownerId, copy.scryfallId, copy.face, copy.token?.name]).toEqual(["t-copia", LUIS, ATRAXA, 1, "Dragón"]);
    expect(state.log.at(-1)?.parts).toEqual([{ player: LUIS }, " creó una copia de ", { card: ATRAXA }, " de ", { player: ANA }]);
  });

  it("si la carta copiada ya no está en el campo, el log dice ficha", () => {
    const state = playing()
      .push(LUIS, "token.created", { tokens: [{ ...soldier, id: "t-copia" }], copyOf: "t-no-existe" })
      .state();
    expect(state.zones[LUIS].battlefield).toHaveLength(1);
    expect(state.log.at(-1)?.parts).toEqual([{ player: LUIS }, " creó una ficha ", "Soldado 1/1"]);
  });

  it("una ficha no puede reusar el id de una carta de otro jugador", () => {
    const state = playing()
      .push(ANA, "card.moved", { cardId: "x1", from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: SOL_RING })
      .push(LUIS, "token.created", { tokens: [{ ...soldier, id: "x1" }, { ...soldier, id: "t-luis" }] })
      .state();
    expect(state.zones[LUIS].battlefield.map((c) => c.id)).toEqual(["t-luis"]);
    expect(state.zones[ANA].battlefield.map((c) => c.id)).toEqual(["x1"]);
  });

  it("fichas, giros y contadores solo con la partida en curso", () => {
    const lobby = table().push(ANA, "token.created", { tokens: [soldier] }).state();
    expect(lobby.zones[ANA].battlefield).toEqual([]);
  });

  it("hay un tope de fichas por jugador", () => {
    const log = playing();
    for (let batch = 0; batch < 16; batch++) {
      log.push(ANA, "token.created", {
        tokens: Array.from({ length: 20 }, (_, i) => ({ ...soldier, id: `t-${batch}-${i}` })),
      });
    }
    expect(log.state().zones[ANA].battlefield.filter((c) => c.token)).toHaveLength(300);
  });

  it("tapete: solo https", () => {
    const state = table()
      .push(ANA, "playmat.set", { url: "https://i.imgur.com/abc.jpg" })
      .push(LUIS, "playmat.set", { url: "javascript:alert(1)" })
      .state();
    expect(state.players[ANA].playmat).toBe("https://i.imgur.com/abc.jpg");
    expect(state.players[LUIS].playmat).toBeUndefined();
  });

  describe("biblioteca: millear, exiliar, revelar y acomodar", () => {
    const milled = (n: number, extra: Record<string, unknown> = {}) => ({
      to: "graveyard",
      faceDown: false,
      mode: null,
      cards: Array.from({ length: n }, (_, i) => ({ id: `m-${i}`, scryfallId: SOL_RING })),
      ...extra,
    });

    it("millear pasa cartas al cementerio y las nombra en el log", () => {
      const state = table().push(ANA, "cards.milled", milled(2)).state();
      expect(state.zones[ANA].library).toBe(97);
      expect(state.zones[ANA].graveyard.map((c) => c.id)).toEqual(["m-0", "m-1"]);
      expect(state.log.at(-1)?.parts).toEqual([
        { player: ANA },
        " milleó 2 cartas de su biblioteca",
        ": ",
        { card: SOL_RING },
        " y ",
        { card: SOL_RING },
      ]);
    });

    it("voltear el calcetín lo dice en el log", () => {
      const state = table().push(ANA, "cards.milled", milled(50, { mode: "half_up" })).state();
      expect(state.zones[ANA].graveyard).toHaveLength(50);
      expect(state.log.at(-1)?.parts).toEqual([
        { player: ANA },
        " volteó el calcetín: milleó 50 cartas (la mitad de su biblioteca, redondeando hacia arriba)",
      ]);
      const all = table().push(ANA, "cards.milled", milled(99, { mode: "all" })).state();
      expect(all.zones[ANA].library).toBe(0);
      expect(all.log.at(-1)?.parts).toEqual([{ player: ANA }, " volteó el calcetín: milleó 99 cartas (toda su biblioteca)"]);
    });

    it("exiliar boca abajo no revela la carta", () => {
      const state = table()
        .push(ANA, "cards.milled", { to: "exile", faceDown: true, mode: null, cards: [{ id: "e-1", scryfallId: null }] })
        .state();
      expect(state.zones[ANA].exile).toEqual([
        { id: "e-1", ownerId: ANA, scryfallId: null, faceDown: true, tapped: false, face: 0 },
      ]);
      expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " exilió 1 carta de su biblioteca", " boca abajo"]);
    });

    it("revelar deja las cartas en la biblioteca y las muestra a todos", () => {
      const state = table()
        .push(ANA, "library.revealed", { cards: [{ id: "r-1", scryfallId: SOL_RING }, { id: "r-2", scryfallId: ATRAXA }] })
        .state();
      expect(state.zones[ANA].library).toBe(99);
      expect(state.lastReveal).toMatchObject({ actorId: ANA, cards: [SOL_RING, ATRAXA] });
      expect(state.log.at(-1)?.parts).toEqual([
        { player: ANA },
        " reveló las primeras 2 cartas de su biblioteca: ",
        { card: SOL_RING },
        " y ",
        { card: ATRAXA },
      ]);
    });

    it("acomodar solo publica cuántas van arriba y al fondo", () => {
      const state = table().push(ANA, "library.arranged", { top: 2, bottom: 1 }).state();
      expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " puso 2 cartas arriba y 1 carta al fondo de su biblioteca"]);
    });

    it("el Scry de vela se llama así en el log", () => {
      const state = table().push(ANA, "library.peeked", { count: 1, all: false, candle: true }).state();
      expect(state.log.at(-1)?.parts).toEqual([
        { player: ANA },
        " hizo Scry de vela (miró la carta de arriba de su biblioteca)",
      ]);
    });

    it("un espectador no puede millear", () => {
      const state = table().push(EVA, "cards.milled", milled(1)).state();
      expect(state.zones[EVA]).toBeUndefined();
      expect(state.log.at(-1)?.parts).not.toContain(" milleó 1 carta de su biblioteca");
    });
  });
});

describe("cartas de otro jugador", () => {
  const toGrave = { cardId: "x1", from: "hand", to: "graveyard", place: null, faceDown: false, scryfallId: SOL_RING };
  const taken = () =>
    table()
      .push(ANA, "cards.drawn", { count: 1 })
      .push(ANA, "card.moved", toGrave)
      .push(LUIS, "card.moved", {
        cardId: "x1",
        from: "graveyard",
        to: "battlefield",
        place: null,
        faceDown: false,
        scryfallId: SOL_RING,
        ownerId: ANA,
        fromPlayer: ANA,
        toPlayer: LUIS,
      });

  it("tomar del cementerio ajeno la pone en mi campo; el dueño no cambia", () => {
    const state = taken().state();
    expect(state.zones[ANA].graveyard).toEqual([]);
    expect(state.zones[LUIS].battlefield).toEqual([
      { id: "x1", ownerId: ANA, scryfallId: SOL_RING, faceDown: false, tapped: false, face: 0 },
    ]);
    expect(state.log.at(-1)?.parts).toEqual([
      { player: LUIS },
      " puso en su campo ",
      { card: SOL_RING },
      " del cementerio de ",
      { player: ANA },
    ]);
  });

  it("quien la controla la gira; al dejar el campo vuelve a las zonas del dueño", () => {
    const state = taken()
      .push(LUIS, "card.tapped", { cardId: "x1", tapped: true })
      .push(LUIS, "card.moved", {
        cardId: "x1",
        from: "battlefield",
        to: "exile",
        place: null,
        faceDown: false,
        scryfallId: SOL_RING,
        ownerId: ANA,
        fromPlayer: LUIS,
        toPlayer: ANA,
      })
      .state();
    expect(state.zones[LUIS].battlefield).toEqual([]);
    expect(state.zones[ANA].exile.map((c) => [c.id, c.ownerId])).toEqual([["x1", ANA]]);
    expect(state.log.at(-1)?.parts).toEqual([
      { player: LUIS },
      " movió ",
      { card: SOL_RING },
      " del campo",
      " al exilio",
      " de ",
      { player: ANA },
    ]);
  });

  it("mandarla a la mano del dueño sube su mano y no se puede deshacer", () => {
    const state = taken()
      .push(LUIS, "card.moved", {
        cardId: "x1",
        from: "battlefield",
        to: "hand",
        place: null,
        faceDown: false,
        scryfallId: null,
        ownerId: ANA,
        fromPlayer: LUIS,
        toPlayer: ANA,
      })
      .state();
    expect(state.zones[ANA].hand).toBe(1);
    expect(state.zones[LUIS].hand).toBe(0);
    expect(lastUndoable(state, LUIS)?.action).toMatchObject({ kind: "move", from: "graveyard", to: "battlefield" });
  });

  it("deshacer la toma la devuelve al cementerio del dueño", () => {
    const state = taken().state();
    expect(lastUndoable(state, LUIS)?.action).toMatchObject({ kind: "move", cardId: "x1", from: "graveyard", to: "battlefield" });
  });

  it("si quien la controla se levanta, vuelve al campo del dueño", () => {
    const state = taken().push(LUIS, "seat.left", {}).state();
    expect(state.zones[ANA].battlefield.map((c) => c.id)).toEqual(["x1"]);
  });

  it("si el dueño se levanta, su carta sale del campo ajeno", () => {
    const state = taken().push(ANA, "seat.left", {}).state();
    expect(state.zones[LUIS].battlefield).toEqual([]);
  });
});
