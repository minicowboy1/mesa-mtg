import { describe, expect, it } from "vitest";
import type { EventRow } from "./events";
import { reduceEvents } from "./reducer";
import { initialGameState, type GameState } from "./state";
import { lastUndoable } from "./undo";

const ANA = "11111111-1111-4111-8111-111111111111";
const LUIS = "22222222-2222-4222-8222-222222222222";
const SWORD = "aaaaaaaa-0000-4000-8000-000000000001";
const BEAR = "aaaaaaaa-0000-4000-8000-000000000002";
const AURA = "aaaaaaaa-0000-4000-8000-000000000003";
const OGRE = "aaaaaaaa-0000-4000-8000-000000000004";

class Log {
  rows: EventRow[] = [];
  push(user: string | null, type: string, payload: unknown): this {
    this.rows.push({ seq: this.rows.length + 1, user_id: user, type, payload, created_at: "2026-10-14T12:00:00Z" });
    return this;
  }
  play(user: string, cardId: string, scryfallId: string): this {
    return this.push(user, "card.moved", { cardId, from: "hand", to: "battlefield", place: null, faceDown: false, scryfallId });
  }
  undo(user: string): this {
    const entry = lastUndoable(this.state(), user);
    return this.push(user, "action.undone", { seq: entry?.seq ?? 1 });
  }
  state(): GameState {
    return reduceEvents(initialGameState(), this.rows);
  }
}

/** Ana tiene una espada y un oso en el campo; Luis, un ogro. */
function table(): Log {
  const seats = [
    { userId: ANA, seatIndex: 0, teamIndex: null },
    { userId: LUIS, seatIndex: 1, teamIndex: null },
  ];
  return new Log()
    .push(ANA, "room.created", { hostId: ANA, format: "commander", settings: { startingLife: 40 }, rulesNote: "" })
    .push(ANA, "seat.joined", { seatIndex: 0, teamIndex: null })
    .push(LUIS, "seat.joined", { seatIndex: 1, teamIndex: null })
    .push(ANA, "game.started", { format: "commander", settings: { startingLife: 40 }, seats })
    .push(ANA, "cards.drawn", { count: 3 })
    .push(LUIS, "cards.drawn", { count: 1 })
    .play(ANA, "sword", SWORD)
    .play(ANA, "bear", BEAR)
    .play(LUIS, "ogre", OGRE);
}

const attachedOf = (state: GameState, user: string, cardId: string) =>
  state.zones[user].battlefield.find((c) => c.id === cardId)?.attachedTo;

describe("anexar cartas", () => {
  it("equipa una carta propia a otra y lo anota en el log", () => {
    const state = table().push(ANA, "card.attached", { cardId: "sword", to: "bear" }).state();
    expect(attachedOf(state, ANA, "sword")).toBe("bear");
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " anexó ", { card: SWORD }, " a ", { card: BEAR }]);
  });

  it("puede anexar a una carta de otro jugador", () => {
    const state = table().push(ANA, "card.attached", { cardId: "sword", to: "ogre" }).state();
    expect(attachedOf(state, ANA, "sword")).toBe("ogre");
    expect(state.log.at(-1)?.parts.slice(-2)).toEqual([" de ", { player: LUIS }]);
  });

  it("solo el que la tiene en su campo la anexa; no a sí misma ni en cadena", () => {
    const base = table().push(ANA, "card.attached", { cardId: "sword", to: "bear" });
    const before = base.state();
    expect(base.push(LUIS, "card.attached", { cardId: "sword", to: "ogre" }).state().zones).toEqual(before.zones);
    expect(base.push(ANA, "card.attached", { cardId: "bear", to: "bear" }).state().zones).toEqual(before.zones);
    // El oso tiene la espada: no se anexa. Y nada se anexa a la espada (ya está anexada).
    expect(base.push(ANA, "card.attached", { cardId: "bear", to: "ogre" }).state().zones).toEqual(before.zones);
    const aura = base.push(ANA, "card.moved", {
      cardId: "aura",
      from: "hand",
      to: "battlefield",
      place: null,
      faceDown: false,
      scryfallId: AURA,
    });
    const blocked = aura.state();
    expect(aura.push(ANA, "card.attached", { cardId: "aura", to: "sword" }).state().zones).toEqual(blocked.zones);
  });

  it("desanexar la deja suelta", () => {
    const state = table()
      .push(ANA, "card.attached", { cardId: "sword", to: "bear" })
      .push(ANA, "card.attached", { cardId: "sword", to: null })
      .state();
    expect(attachedOf(state, ANA, "sword")).toBeUndefined();
    expect(state.log.at(-1)?.parts).toEqual([{ player: ANA }, " desanexó ", { card: SWORD }]);
  });

  it("se suelta sola cuando el anfitrión deja el campo", () => {
    const state = table()
      .push(ANA, "card.attached", { cardId: "sword", to: "ogre" })
      .push(LUIS, "card.moved", { cardId: "ogre", from: "battlefield", to: "graveyard", place: null, faceDown: false, scryfallId: OGRE })
      .state();
    expect(state.zones[ANA].battlefield.map((c) => c.id)).toEqual(["sword", "bear"]);
    expect(attachedOf(state, ANA, "sword")).toBeUndefined();
  });

  it("deshacer vuelve al anfitrión anterior", () => {
    const moved = table()
      .push(ANA, "card.attached", { cardId: "sword", to: "bear" })
      .push(ANA, "card.attached", { cardId: "sword", to: "ogre" })
      .undo(ANA);
    expect(attachedOf(moved.state(), ANA, "sword")).toBe("bear");
    expect(moved.state().log.at(-1)?.parts).toEqual([{ player: ANA }, " deshizo la anexión", " de ", { card: SWORD }]);
    expect(attachedOf(moved.undo(ANA).state(), ANA, "sword")).toBeUndefined();
  });

  it("deshacer un soltar no arma cadenas si mientras tanto le anexaron algo", () => {
    const state = table()
      .push(ANA, "card.attached", { cardId: "sword", to: "bear" })
      .push(ANA, "card.attached", { cardId: "sword", to: null })
      .push(LUIS, "card.attached", { cardId: "ogre", to: "sword" })
      .undo(ANA)
      .state();
    expect(attachedOf(state, LUIS, "ogre")).toBe("sword");
    expect(attachedOf(state, ANA, "sword")).toBeFalsy();
  });
});
