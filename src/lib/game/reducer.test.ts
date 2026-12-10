import { describe, expect, it } from "vitest";
import type { EventRow } from "./events";
import { applyEventRow, reduceEvents } from "./reducer";
import { canEditLife, isActive } from "./selectors";
import { initialGameState, type GameState } from "./state";
import { lastUndoable } from "./undo";

const ANA = "11111111-1111-4111-8111-111111111111";
const LUIS = "22222222-2222-4222-8222-222222222222";
const EVA = "33333333-3333-4333-8333-333333333333";
const TOM = "44444444-4444-4444-8444-444444444444";

class Log {
  rows: EventRow[] = [];
  push(user: string | null, type: string, payload: unknown): this {
    this.rows.push({
      seq: this.rows.length + 1,
      user_id: user,
      type,
      payload,
      created_at: new Date(Date.UTC(2026, 9, 9, 12, 0, this.rows.length)).toISOString(),
    });
    return this;
  }
  state(): GameState {
    return reduceEvents(initialGameState(), this.rows);
  }
}

function commanderTable(): Log {
  return new Log()
    .push(ANA, "room.created", { hostId: ANA, format: "commander", settings: { startingLife: 40 }, rulesNote: "" })
    .push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null })
    .push(LUIS, "seat.joined", { seatIndex: 1, teamIndex: null })
    .push(EVA, "seat.joined", { seatIndex: 2, teamIndex: null })
    .push(ANA, "game.started", {
      format: "commander",
      settings: { startingLife: 40 },
      seats: [
        { userId: ANA, seatIndex: 0, teamIndex: null },
        { userId: LUIS, seatIndex: 1, teamIndex: null },
        { userId: EVA, seatIndex: 2, teamIndex: null },
      ],
    });
}

function twoHeadedGiant(): Log {
  const seats = [
    { userId: ANA, seatIndex: 0, teamIndex: 0 },
    { userId: LUIS, seatIndex: 1, teamIndex: 0 },
    { userId: EVA, seatIndex: 2, teamIndex: 1 },
    { userId: TOM, seatIndex: 3, teamIndex: 1 },
  ];
  const log = new Log().push(ANA, "room.created", {
    hostId: ANA,
    format: "two_headed_giant",
    settings: { startingLife: 30 },
    rulesNote: "",
  });
  for (const seat of seats) log.push(seat.userId, "seat.joined", { seatIndex: seat.seatIndex, teamIndex: seat.teamIndex });
  return log.push(ANA, "game.started", { format: "two_headed_giant", settings: { startingLife: 30 }, seats });
}

describe("reducer", () => {
  it("arma la mesa y empieza con la vida del formato", () => {
    const state = commanderTable().state();
    expect(state.seq).toBe(5);
    expect(state.status).toBe("playing");
    expect(Object.values(state.players).map((p) => p.life)).toEqual([40, 40, 40]);
    expect(state.turn).toEqual({ number: 1, active: { kind: "player", userId: ANA }, phase: null });
  });

  it("cada quien cambia su vida; el anfitrión puede cambiar cualquiera", () => {
    const state = commanderTable()
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -4 })
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: EVA }, delta: -10 }) // ignorado
      .push(ANA, "life.set", { target: { kind: "player", userId: EVA }, value: 35 })
      .state();
    expect(state.players[LUIS].life).toBe(36);
    expect(state.players[EVA].life).toBe(35);
    expect(state.log.at(-1)?.parts).toEqual([{ player: EVA }, ": vida 40 → 35 (−5)", " · por ", { player: ANA }]);
    expect(state.seq).toBe(8);
  });

  it("ignora vida antes de empezar y payloads inválidos, pero avanza el seq", () => {
    const state = new Log()
      .push(ANA, "room.created", { hostId: ANA, format: "duel", settings: { startingLife: 20 }, rulesNote: "" })
      .push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null })
      .push(ANA, "life.adjusted", { target: { kind: "player", userId: ANA }, delta: -1 })
      .push(ANA, "life.adjusted", { target: { kind: "player", userId: ANA }, delta: "mucho" })
      .push(ANA, "evento.desconocido", {})
      .state();
    expect(state.seq).toBe(5);
    expect(state.players[ANA].life).toBe(20);
  });

  it("pasar turno rota en orden de asiento y descarta pases duplicados", () => {
    const state = commanderTable()
      .push(ANA, "phase.set", { phase: "combat" })
      .push(ANA, "turn.passed", { turn: 1 })
      .push(ANA, "turn.passed", { turn: 1 }) // doble clic: ya no es turno 1
      .push(EVA, "turn.passed", { turn: 2 }) // no es su turno ni anfitriona
      .state();
    expect(state.turn).toEqual({ number: 2, active: { kind: "player", userId: LUIS }, phase: "untap" });
  });

  it("vuelve al primer asiento después del último", () => {
    const state = commanderTable()
      .push(ANA, "turn.passed", { turn: 1 })
      .push(LUIS, "turn.passed", { turn: 2 })
      .push(EVA, "turn.passed", { turn: 3 })
      .state();
    expect(state.turn.active).toEqual({ kind: "player", userId: ANA });
    expect(state.turn.number).toBe(4);
  });

  it("si se va quien tiene el turno, pasa al siguiente", () => {
    const state = commanderTable().push(ANA, "turn.passed", { turn: 1 }).push(LUIS, "seat.left", {}).state();
    expect(state.players[LUIS]).toBeUndefined();
    expect(state.turn.active).toEqual({ kind: "player", userId: EVA });
    expect(state.turn.number).toBe(2);
  });

  it("el anfitrión expulsa a alguien: pierde el asiento, el turno pasa y queda en el log", () => {
    const state = commanderTable()
      .push(ANA, "turn.passed", { turn: 1 })
      .push(ANA, "room.kicked", { userId: LUIS, seated: true })
      .state();
    expect(state.players[LUIS]).toBeUndefined();
    expect(state.zones[LUIS]).toBeUndefined();
    expect(state.turn.active).toEqual({ kind: "player", userId: EVA });
    expect(state.banned).toEqual([LUIS]);
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " expulsó a ", { player: LUIS }, " de la mesa"]);
  });

  it("expulsar a un espectador y dejarlo volver", () => {
    const kicked = commanderTable().push(ANA, "room.kicked", { userId: TOM, seated: false });
    expect(kicked.state().banned).toEqual([TOM]);
    expect(Object.keys(kicked.state().players)).toHaveLength(3);
    const state = kicked.push(ANA, "room.readmitted", { userId: TOM }).state();
    expect(state.banned).toEqual([]);
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " dejó volver a ", { player: TOM }]);
  });

  it("Two-Headed Giant: vida compartida que edita cualquiera del equipo", () => {
    const state = twoHeadedGiant()
      .push(LUIS, "life.adjusted", { target: { kind: "team", teamIndex: 0 }, delta: -3 })
      .push(EVA, "life.adjusted", { target: { kind: "team", teamIndex: 0 }, delta: -5 }) // otro equipo: ignorado
      .push(TOM, "life.adjusted", { target: { kind: "team", teamIndex: 1 }, delta: 2 })
      .state();
    expect(state.teams.map((t) => t.life)).toEqual([27, 32]);
    expect(canEditLife(state, EVA, { kind: "team", teamIndex: 1 })).toBe(true);
    expect(canEditLife(state, EVA, { kind: "team", teamIndex: 0 })).toBe(false);
  });

  it("Two-Headed Giant: el turno es del equipo y cualquiera de los dos lo pasa", () => {
    const state = twoHeadedGiant().push(LUIS, "turn.passed", { turn: 1 }).state();
    expect(state.turn.active).toEqual({ kind: "team", teamIndex: 1 });
    expect(isActive(state, TOM)).toBe(true);
    expect(isActive(state, ANA)).toBe(false);
  });

  it("reiniciar la partida devuelve vidas y turno al inicio", () => {
    const log = commanderTable()
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -12 })
      .push(ANA, "turn.passed", { turn: 1 });
    const restarted = log
      .push(ANA, "game.started", {
        format: "duel",
        settings: { startingLife: 20 },
        seats: [
          { userId: ANA, seatIndex: 0, teamIndex: null },
          { userId: LUIS, seatIndex: 1, teamIndex: null },
        ],
      })
      .state();
    expect(restarted.format).toBe("duel");
    expect(Object.keys(restarted.players).sort()).toEqual([ANA, LUIS]);
    expect(restarted.players[LUIS].life).toBe(20);
    expect(restarted.turn).toEqual({ number: 1, active: { kind: "player", userId: ANA }, phase: null });
  });

  it("intercambiar asientos cambia el orden de turno", () => {
    const state = commanderTable()
      .push(ANA, "seat.moved", {
        moves: [
          { userId: EVA, seatIndex: 1, teamIndex: null },
          { userId: LUIS, seatIndex: 2, teamIndex: null },
        ],
      })
      .push(ANA, "turn.passed", { turn: 1 })
      .state();
    expect(state.turn.active).toEqual({ kind: "player", userId: EVA });
  });

  it("rechaza eventos fuera de orden", () => {
    const state = commanderTable().state();
    expect(() =>
      applyEventRow(state, { seq: 7, user_id: ANA, type: "phase.set", payload: { phase: null }, created_at: "" }),
    ).toThrow();
  });
});

describe("volver al lobby", () => {
  it("solo el anfitrión, y la partida queda en lobby", () => {
    const rows: EventRow[] = [];
    const push = (user: string, type: string, payload: unknown) =>
      rows.push({ seq: rows.length + 1, user_id: user, type, payload, created_at: "2026-10-12T00:00:00Z" });
    push(ANA, "room.created", { hostId: ANA, format: "duel", settings: { startingLife: 20 }, rulesNote: "" });
    push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null });
    push(LUIS, "seat.joined", { seatIndex: 1, teamIndex: null });
    push(ANA, "game.started", {
      format: "duel",
      settings: { startingLife: 20 },
      seats: [
        { userId: ANA, seatIndex: 0, teamIndex: null },
        { userId: LUIS, seatIndex: 1, teamIndex: null },
      ],
    });
    push(LUIS, "room.lobby", {});
    expect(reduceEvents(initialGameState(), rows).status).toBe("playing");
    push(ANA, "room.lobby", {});
    const state = reduceEvents(initialGameState(), rows);
    expect(state.status).toBe("lobby");
    expect(state.turn.active).toBeNull();
  });
});

describe("daño de comandante", () => {
  it("se anota por atacante, suma un total y no hace perder a nadie", () => {
    const state = commanderTable()
      .push(ANA, "commander.damage", { from: ANA, to: LUIS, amount: 5 })
      .push(LUIS, "commander.damage", { from: ANA, to: LUIS, amount: 1 }) // lo anota quien lo recibe
      .push(EVA, "commander.damage", { from: EVA, to: LUIS, amount: 3 })
      .push(ANA, "commander.damage", { from: ANA, to: LUIS, amount: 20 })
      .state();
    expect(state.players[LUIS].commanderDamage).toEqual({ [ANA]: 26, [EVA]: 3 });
    expect(state.players[LUIS].life).toBe(40);
    expect(state.log.at(-1)?.parts).toEqual([
      { player: ANA },
      " le hizo 20 de daño de comandante a ",
      { player: LUIS },
      " (total 26)",
    ]);
  });

  it("solo atacante, receptor o anfitrión; corregir a 0 lo borra", () => {
    const state = commanderTable()
      .push(EVA, "commander.damage", { from: LUIS, to: ANA, amount: 4 }) // tercero: ignorado
      .push(LUIS, "commander.damage", { from: LUIS, to: LUIS, amount: 4 }) // a sí mismo: ignorado
      .push(LUIS, "commander.damage", { from: LUIS, to: EVA, amount: 2 })
      .push(ANA, "commander.damage", { from: LUIS, to: EVA, amount: -5 }) // anfitriona corrige
      .state();
    expect(state.players[ANA].commanderDamage).toBeUndefined();
    expect(state.players[EVA].commanderDamage).toBeUndefined();
    expect(state.log.at(-1)?.parts.at(-1)).toEqual({ player: ANA });
  });

  it("una partida nueva lo reinicia", () => {
    const seats = [
      { userId: ANA, seatIndex: 0, teamIndex: null },
      { userId: LUIS, seatIndex: 1, teamIndex: null },
    ];
    const state = commanderTable()
      .push(ANA, "commander.damage", { from: ANA, to: LUIS, amount: 7 })
      .push(ANA, "game.started", { format: "commander", settings: { startingLife: 40 }, seats })
      .state();
    expect(state.players[LUIS].commanderDamage).toBeUndefined();
  });
});

describe("contadores de jugador", () => {
  it("nombre libre: añadir, quitar, fijar; en 0 desaparece", () => {
    const state = commanderTable()
      .push(LUIS, "counter.added", { ownerId: LUIS, name: "Experiencia", amount: 1 })
      .push(LUIS, "counter.added", { ownerId: LUIS, name: "experiencia", amount: 2 }) // mismo contador
      .push(LUIS, "counter.set", { ownerId: LUIS, name: "Veneno", amount: 4 })
      .push(LUIS, "counter.removed", { ownerId: LUIS, name: "Veneno", amount: 9 })
      .state();
    expect(state.players[LUIS].counters).toEqual({ Experiencia: 3 });
    expect(state.log.at(-1)?.parts).toEqual([{ player: LUIS }, " quitó el contador Veneno (tenía 4)"]);
  });

  it("solo el dueño o el anfitrión; los eventos viejos de veneno siguen funcionando", () => {
    const state = commanderTable()
      .push(EVA, "counter.added", { ownerId: LUIS, name: "Energía", amount: 3 }) // ajeno: ignorado
      .push(ANA, "counter.added", { ownerId: LUIS, name: "Energía", amount: 3 })
      .push(EVA, "player.counter", { kind: "poison", delta: 2 })
      .state();
    expect(state.players[LUIS].counters).toEqual({ Energía: 3 });
    expect(state.players[EVA].counters).toEqual({ Veneno: 2 });
    expect(state.log.at(-2)?.parts).toEqual([{ player: LUIS }, " añadió el contador Energía: 3", " · por ", { player: ANA }]);
  });
});

describe("dados", () => {
  it("anota la tirada en el log y como última tirada", () => {
    const state = commanderTable()
      .push(LUIS, "dice.rolled", { sides: 6, count: 2, rolls: [3, 5], result: 8 })
      .push(EVA, "dice.rolled", { sides: 2, result: 2 })
      .state();
    expect(state.log.at(-2)?.parts).toEqual([{ player: LUIS }, " tiró 2d6: 3 + 5 = 8"]);
    expect(state.log.at(-1)?.parts).toEqual([{ player: EVA }, " lanzó una moneda: cruz"]);
    expect(state.lastRoll).toMatchObject({ actorId: EVA, sides: 2, result: 2, seq: 7 });
  });

  it("descarta tiradas incoherentes y de quien no está sentado", () => {
    const state = commanderTable()
      .push(LUIS, "dice.rolled", { sides: 6, result: 9 })
      .push(LUIS, "dice.rolled", { sides: 6, count: 2, rolls: [3, 5], result: 7 })
      .push(TOM, "dice.rolled", { sides: 20, result: 20 })
      .state();
    expect(state.lastRoll).toBeNull();
    expect(state.seq).toBe(8);
  });
});

describe("deshacer", () => {
  it("revierte el último cambio de vida propio con un evento nuevo", () => {
    const log = commanderTable()
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -3 }) // seq 6
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -5 }); // seq 7
    expect(lastUndoable(log.state(), LUIS)?.seq).toBe(7);
    const state = log.push(LUIS, "action.undone", { seq: 7 }).state();
    expect(state.players[LUIS].life).toBe(37);
    expect(state.log.at(-1)?.parts).toEqual([{ player: LUIS }, " deshizo el cambio de vida", " (vida 32 → 37)"]);
    expect(lastUndoable(state, LUIS)?.seq).toBe(6);
  });

  it("ignora dobles clics, acciones ajenas y deshace de forma relativa", () => {
    const state = commanderTable()
      .push(ANA, "commander.damage", { from: ANA, to: LUIS, amount: 5 }) // seq 6
      .push(LUIS, "commander.damage", { from: ANA, to: LUIS, amount: 2 }) // seq 7 (de Luis)
      .push(LUIS, "action.undone", { seq: 6 }) // no es suya: ignorado
      .push(ANA, "action.undone", { seq: 6 })
      .push(ANA, "action.undone", { seq: 6 }) // doble clic: ignorado
      .state();
    expect(state.players[LUIS].commanderDamage).toEqual({ [ANA]: 2 });
    expect(lastUndoable(state, ANA)).toBeNull();
    expect(lastUndoable(state, LUIS)?.seq).toBe(7);
  });

  it("contadores: deshace la diferencia, aunque el contador haya desaparecido", () => {
    const state = commanderTable()
      .push(EVA, "counter.set", { ownerId: EVA, name: "Veneno", amount: 3 })
      .push(EVA, "counter.removed", { ownerId: EVA, name: "veneno", amount: 3 }) // seq 7
      .push(EVA, "action.undone", { seq: 7 })
      .state();
    expect(state.players[EVA].counters).toEqual({ Veneno: 3 });
  });

  it("movimiento de carta: marca la vuelta y no la apila como acción nueva", () => {
    const card = "c1";
    const log = commanderTable()
      .push(LUIS, "card.moved", { cardId: card, from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: "s1" }) // seq 6
      .push(LUIS, "action.undone", { seq: 6 });
    expect(log.state().undo[LUIS].reverting).toEqual({ cardId: card, from: "battlefield", to: "hand", seq: 7 });
    expect(log.state().log.at(-1)?.parts).toEqual([{ player: LUIS }, " deshizo el movimiento de ", { card: "s1" }]);
    const state = log
      .push(LUIS, "card.moved", { cardId: card, from: "battlefield", to: "hand", place: null, faceDown: false, scryfallId: null })
      .state();
    expect(state.zones[LUIS].battlefield).toEqual([]);
    expect(lastUndoable(state, LUIS)).toBeNull();
    expect(state.undo[LUIS].reverting).toBeUndefined();
  });

  it("otra acción entre el deshacer y la vuelta de la carta no la apila como nueva", () => {
    const card = "c1";
    const state = commanderTable()
      .push(LUIS, "card.moved", { cardId: card, from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: "s1" }) // seq 6
      .push(LUIS, "action.undone", { seq: 6 })
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -1 })
      .push(LUIS, "card.moved", { cardId: card, from: "battlefield", to: "hand", place: null, faceDown: false, scryfallId: null })
      .state();
    expect(lastUndoable(state, LUIS)?.action.kind).toBe("life");
    expect(state.undo[LUIS].stack).toHaveLength(1);
  });

  it("si la vuelta nunca llega, la marca caduca y no se traga un movimiento futuro", () => {
    const card = "c1";
    const log = commanderTable()
      .push(LUIS, "card.moved", { cardId: card, from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId: "s1" })
      .push(LUIS, "action.undone", { seq: 6 });
    for (let i = 0; i < 60; i++) log.push(ANA, "phase.set", { phase: i % 2 ? "main1" : "combat" });
    const state = log
      .push(LUIS, "card.moved", { cardId: card, from: "battlefield", to: "hand", place: null, faceDown: false, scryfallId: null })
      .state();
    expect(lastUndoable(state, LUIS)?.action.kind).toBe("move");
  });

  it("levantarse borra lo que tenía para deshacer", () => {
    const state = commanderTable()
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -3 })
      .push(LUIS, "seat.left", {})
      .state();
    expect(state.undo[LUIS]).toBeUndefined();
  });

  it("una partida nueva vacía lo que se podía deshacer", () => {
    const seats = [
      { userId: ANA, seatIndex: 0, teamIndex: null },
      { userId: LUIS, seatIndex: 1, teamIndex: null },
    ];
    const state = commanderTable()
      .push(LUIS, "life.adjusted", { target: { kind: "player", userId: LUIS }, delta: -3 })
      .push(ANA, "game.started", { format: "commander", settings: { startingLife: 40 }, seats })
      .state();
    expect(state.undo).toEqual({});
  });
});

describe("impuesto de comandante", () => {
  const ATRAXA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const TYMNA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const seats = [
    { userId: ANA, seatIndex: 0, teamIndex: null },
    { userId: LUIS, seatIndex: 1, teamIndex: null },
  ];
  function withDecks(): Log {
    return new Log()
      .push(ANA, "room.created", { hostId: ANA, format: "commander", settings: { startingLife: 40 }, rulesNote: "" })
      .push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null })
      .push(LUIS, "seat.joined", { seatIndex: 1, teamIndex: null })
      .push(ANA, "game.started", {
        format: "commander",
        settings: { startingLife: 40 },
        seats,
        decks: [
          { userId: ANA, deckName: null, library: 98, sideboard: 0, command: [{ id: "c1", scryfallId: ATRAXA }, { id: "c2", scryfallId: TYMNA }] },
          { userId: LUIS, deckName: null, library: 0, sideboard: 0, command: [] },
        ],
      });
  }

  it("se anota por carta de mando y queda en el log", () => {
    const state = withDecks()
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "c1", delta: 2 })
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "c1", delta: 2 })
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "c2", delta: 2 })
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "c2", delta: -2 })
      .state();
    expect(state.players[ANA].commanders).toHaveLength(2);
    expect(state.players[ANA].commandTax).toEqual({ c1: 4 });
    expect(state.log.at(-3)?.parts).toEqual([{ player: ANA }, ": impuesto", " de ", { card: ATRAXA }, " 2 → 4 (+2)"]);
  });

  it("sin mazo usa un comandante genérico; solo dueño o anfitrión; cartas ajenas no", () => {
    const state = withDecks()
      .push(LUIS, "commander.tax", { ownerId: LUIS, cardId: "commander", delta: 2 })
      .push(LUIS, "commander.tax", { ownerId: ANA, cardId: "c1", delta: 2 }) // ajeno: ignorado
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "x9", delta: 2 }) // no es de mando: ignorado
      .push(ANA, "commander.tax", { ownerId: LUIS, cardId: "commander", delta: 2 }) // anfitriona
      .push(LUIS, "commander.tax", { ownerId: LUIS, cardId: "commander", delta: -9 }) // no baja de 0
      .state();
    expect(state.players[ANA].commandTax).toBeUndefined();
    expect(state.players[LUIS].commandTax).toBeUndefined();
    expect(state.log.at(-2)?.parts).toEqual([{ player: LUIS }, ": impuesto", " de su comandante", " 2 → 4 (+2)", " · por ", { player: ANA }]);
  });

  it("se deshace y una partida nueva lo reinicia", () => {
    const log = withDecks()
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "c1", delta: 2 })
      .push(ANA, "commander.tax", { ownerId: ANA, cardId: "c1", delta: 2 }); // seq 6
    const undone = log.push(ANA, "action.undone", { seq: 6 }).state();
    expect(undone.players[ANA].commandTax).toEqual({ c1: 2 });
    expect(undone.log.at(-1)?.parts).toEqual([{ player: ANA }, " deshizo el impuesto de comandante", " (4 → 2)"]);
    const restarted = log.push(ANA, "game.started", { format: "commander", settings: { startingLife: 40 }, seats }).state();
    expect(restarted.players[ANA].commandTax).toBeUndefined();
    expect(restarted.players[ANA].commanders).toBeUndefined();
  });
});

describe("vida en grupo", () => {
  it("cada oponente pierde X: cualquier jugador sentado puede pedirlo", () => {
    const state = commanderTable().push(LUIS, "life.group", { mode: "opponents_lose", amount: 3 }).state();
    expect(state.players[ANA].life).toBe(37);
    expect(state.players[LUIS].life).toBe(40);
    expect(state.players[EVA].life).toBe(37);
    expect(state.log.at(-1)?.parts).toEqual([
      { player: LUIS },
      " hizo que cada oponente pierda 3 de vida",
      " (",
      { player: ANA },
      " 40 → 37",
      ", ",
      { player: EVA },
      " 40 → 37",
      ")",
    ]);
  });

  it("drenar: el autor gana lo que perdieron todos sus oponentes", () => {
    const state = commanderTable().push(EVA, "life.group", { mode: "drain", amount: 2 }).state();
    expect([state.players[ANA].life, state.players[LUIS].life, state.players[EVA].life]).toEqual([38, 38, 44]);
  });

  it("todos pierden o ganan, incluido el autor", () => {
    const state = commanderTable()
      .push(ANA, "life.group", { mode: "everyone_loses", amount: 5 })
      .push(ANA, "life.group", { mode: "everyone_gains", amount: 1 })
      .state();
    expect(Object.values(state.players).map((p) => p.life)).toEqual([36, 36, 36]);
  });

  it("en formatos de equipo, los oponentes son el otro equipo", () => {
    const state = twoHeadedGiant().push(LUIS, "life.group", { mode: "drain", amount: 3 }).state();
    expect(state.teams).toEqual([{ life: 33 }, { life: 27 }]);
  });

  it("se ignora fuera de partida o si no estás sentado", () => {
    const log = new Log()
      .push(ANA, "room.created", { hostId: ANA, format: "commander", settings: { startingLife: 40 }, rulesNote: "" })
      .push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null })
      .push(ANA, "life.group", { mode: "everyone_loses", amount: 3 });
    expect(log.state().players[ANA].life).toBe(40);
    const playing = commanderTable().push(TOM, "life.group", { mode: "opponents_lose", amount: 3 }).state();
    expect(Object.values(playing.players).map((p) => p.life)).toEqual([40, 40, 40]);
  });

  it("se deshace de una sola vez, sin pisar cambios posteriores", () => {
    const log = commanderTable()
      .push(EVA, "life.group", { mode: "drain", amount: 2 }) // 6
      .push(ANA, "life.adjusted", { target: { kind: "player", userId: ANA }, delta: -5 });
    expect(lastUndoable(log.state(), EVA)?.seq).toBe(6);
    const state = log.push(EVA, "action.undone", { seq: 6 }).state();
    expect([state.players[ANA].life, state.players[LUIS].life, state.players[EVA].life]).toEqual([35, 40, 40]);
    expect(state.log.at(-1)?.parts.slice(0, 2)).toEqual([{ player: EVA }, " deshizo la vida en grupo"]);
  });
});

describe("marcas de mesa", () => {
  it("Monarca e Iniciativa: uno a la vez, cualquiera sentado las mueve", () => {
    const state = commanderTable()
      .push(ANA, "designation.set", { kind: "monarch", holder: ANA })
      .push(LUIS, "designation.set", { kind: "monarch", holder: LUIS })
      .push(LUIS, "designation.set", { kind: "initiative", holder: EVA })
      .state();
    expect(state.designations).toEqual({ monarch: LUIS, initiative: EVA });
    expect(state.log.at(-1)?.parts).toEqual([{ player: EVA }, " tomó la Iniciativa", " · por ", { player: LUIS }]);
  });

  it("no se le da a alguien que no está sentado y se libera si su dueño se levanta", () => {
    const state = commanderTable()
      .push(ANA, "designation.set", { kind: "monarch", holder: TOM })
      .push(ANA, "designation.set", { kind: "initiative", holder: LUIS })
      .push(LUIS, "seat.left", {})
      .state();
    expect(state.designations).toEqual({});
  });

  it("día y noche, y todo vuelve a cero en una partida nueva", () => {
    const log = commanderTable()
      .push(EVA, "daynight.set", { value: "day" })
      .push(EVA, "daynight.set", { value: "night" })
      .push(ANA, "designation.set", { kind: "monarch", holder: ANA });
    expect(log.state().dayNight).toBe("night");
    const restarted = log
      .push(ANA, "game.started", {
        format: "commander",
        settings: { startingLife: 40 },
        seats: [{ userId: ANA, seatIndex: 0, teamIndex: null }],
      })
      .state();
    expect(restarted.dayNight).toBeNull();
    expect(restarted.designations).toEqual({});
  });

  it("deshacer devuelve la marca a quien la tenía", () => {
    const log = commanderTable()
      .push(ANA, "designation.set", { kind: "monarch", holder: ANA })
      .push(LUIS, "designation.set", { kind: "monarch", holder: LUIS }) // 7
      .push(EVA, "daynight.set", { value: "day" }); // 8
    const state = log.push(LUIS, "action.undone", { seq: 7 }).push(EVA, "action.undone", { seq: 8 }).state();
    expect(state.designations).toEqual({ monarch: ANA });
    expect(state.dayNight).toBeNull();
  });
});

describe("cabaña", () => {
  it("cualquier jugador sentado pone o apaga la tele; los espectadores no", () => {
    const log = commanderTable()
      .push(LUIS, "cabin.video", { videoId: "dQw4w9WgXcQ", start: 42 })
      .push(TOM, "cabin.video", { videoId: "aaaaaaaaaaa" });
    expect(log.state().cabin.video).toEqual({ id: "dQw4w9WgXcQ", start: 42, by: LUIS, seq: 6 });
    expect(log.state().log.at(-1)?.parts).toEqual([{ player: LUIS }, " puso un video en la tele"]);
    expect(log.push(EVA, "cabin.video", { videoId: null }).state().cabin.video).toBeNull();
  });

  it("rechaza ids que no son de YouTube", () => {
    const state = commanderTable().push(ANA, "cabin.video", { videoId: "javascript:x" }).state();
    expect(state.cabin.video).toBeNull();
  });

  it("fotos por marco, solo https, y siguen ahí en una partida nueva", () => {
    const log = commanderTable()
      .push(ANA, "cabin.photo", { slot: 1, url: "https://i.imgur.com/abc.jpg" })
      .push(EVA, "cabin.photo", { slot: 3, url: "http://inseguro.com/x.jpg" })
      .push(EVA, "cabin.photo", { slot: 9, url: "https://i.imgur.com/x.jpg" })
      .push(ANA, "game.started", {
        format: "commander",
        settings: { startingLife: 40 },
        seats: [{ userId: ANA, seatIndex: 0, teamIndex: null }],
      });
    expect(log.state().cabin.photos).toEqual([null, "https://i.imgur.com/abc.jpg", null, null]);
    const cleared = log.push(ANA, "cabin.photo", { slot: 1, url: null }).state();
    expect(cleared.cabin.photos).toEqual([null, null, null, null]);
    expect(cleared.log.at(-1)?.parts).toEqual([{ player: ANA }, " descolgó la foto del marco 2"]);
  });
});

describe("ids de jugador", () => {
  it("un id que no es UUID (constructor, toString) no crea jugadores fantasma", () => {
    const state = commanderTable()
      .push(LUIS, "commander.damage", { from: LUIS, to: "constructor", amount: 3 })
      .push(LUIS, "designation.set", { kind: "monarch", holder: "toString" })
      .push(LUIS, "turn.passed", { turn: 1 })
      .push(LUIS, "turn.passed", { turn: 2 })
      .push(EVA, "turn.passed", { turn: 3 })
      .state();
    expect(Object.keys(state.players).sort()).toEqual([ANA, LUIS, EVA].sort());
    expect(state.designations).toEqual({});
    expect(state.turn.active).toEqual({ kind: "player", userId: ANA });
  });

  it("un contador llamado como una propiedad heredada empieza en cero", () => {
    const state = commanderTable().push(LUIS, "counter.added", { ownerId: LUIS, name: "valueOf", amount: 2 }).state();
    expect(state.players[LUIS].counters).toEqual({ valueOf: 2 });
    const proto = commanderTable().push(LUIS, "counter.added", { ownerId: LUIS, name: "__proto__", amount: 2 }).state();
    expect(proto.players[LUIS].counters).toBeUndefined();
  });
});
