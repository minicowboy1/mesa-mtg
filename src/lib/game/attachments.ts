import type { GameEvent } from "./events";
import type { GameState, LogPart, PlayerZones, TableCard } from "./state";

// Cartas anexadas (equipos, auras, fortificaciones…). La app no decide qué se
// puede anexar a qué: solo recuerda la relación para dibujarlas juntas. El
// anfitrión se busca por id en el campo de todos, así que sigue valiendo si
// cambia de control. Un nivel: el anfitrión no puede estar anexado y lo
// anexado no tiene anexos.

type LogFn = (state: GameState, event: GameEvent, parts: LogPart[]) => GameState;

/** Carta del campo de cualquier jugador, con el jugador en cuyo campo está. */
export function findOnBattlefield(state: GameState, cardId: string): { playerId: string; card: TableCard } | null {
  for (const [playerId, zones] of Object.entries(state.zones)) {
    const card = zones.battlefield.find((c) => c.id === cardId);
    if (card) return { playerId, card };
  }
  return null;
}

export interface Attached {
  /** Jugador en cuyo campo está la carta anexada (puede no ser el del anfitrión). */
  playerId: string;
  card: TableCard;
}

/** Cartas anexadas a cada carta del campo, por id del anfitrión. */
export function attachmentsByHost(state: GameState): Map<string, Attached[]> {
  const map = new Map<string, Attached[]>();
  for (const [playerId, zones] of Object.entries(state.zones)) {
    for (const card of zones.battlefield) {
      if (!card.attachedTo) continue;
      map.set(card.attachedTo, [...(map.get(card.attachedTo) ?? []), { playerId, card }]);
    }
  }
  return map;
}

function hasAttachments(state: GameState, cardId: string): boolean {
  return Object.values(state.zones).some((z) => z.battlefield.some((c) => c.attachedTo === cardId));
}

/** ¿Se puede anexar `hostId` como anfitrión? (en el campo y sin estar anexado a otra). */
export function canHost(state: GameState, hostId: string): boolean {
  const host = findOnBattlefield(state, hostId);
  return !!host && !host.card.attachedTo;
}

/** ¿`actor` puede anexar la carta `cardId` de su campo a `to`? (null = soltarla). */
export function canAttach(state: GameState, actor: string, cardId: string, to: string | null): boolean {
  const card = state.zones[actor]?.battlefield.find((c) => c.id === cardId);
  if (!card) return false;
  if (to === null) return !!card.attachedTo;
  if (to === cardId || card.attachedTo === to || !canHost(state, to)) return false;
  return !hasAttachments(state, cardId);
}

export function setAttachment(state: GameState, playerId: string, cardId: string, to: string | null): GameState {
  const zones = state.zones[playerId];
  const battlefield = zones.battlefield.map((c) => {
    if (c.id !== cardId) return c;
    const next = { ...c };
    if (to) next.attachedTo = to;
    else delete next.attachedTo;
    return next;
  });
  return { ...state, zones: { ...state.zones, [playerId]: { ...zones, battlefield } } };
}

/** Nombre para el log de una carta del campo. */
export function attachedPart(card: TableCard): LogPart {
  if (card.scryfallId) return { card: card.scryfallId };
  return card.token && !card.faceDown ? `la ficha ${card.token.name}` : "una carta";
}

export function applyAttach(state: GameState, event: Extract<GameEvent, { type: "card.attached" }>, log: LogFn): GameState {
  const actor = event.actorId;
  if (actor === null || state.status !== "playing") return state;
  const { cardId, to } = event.payload;
  if (!canAttach(state, actor, cardId, to)) return state;
  const card = state.zones[actor].battlefield.find((c) => c.id === cardId)!;
  const parts: LogPart[] = [{ player: actor }];
  if (to) {
    const host = findOnBattlefield(state, to)!;
    parts.push(" anexó ", attachedPart(card), " a ", attachedPart(host.card));
    if (host.playerId !== actor) parts.push(" de ", { player: host.playerId });
  } else {
    parts.push(" desanexó ", attachedPart(card));
  }
  return log(setAttachment(state, actor, cardId, to), event, parts);
}

/**
 * Suelta lo anexado a cartas que ya no están en el campo (murieron, volvieron a
 * la mano, su dueño se fue…). Devuelve el mismo objeto si no hubo cambios.
 */
export function pruneAttachments(state: GameState): GameState {
  const orphan = (c: TableCard) => !!c.attachedTo && !findOnBattlefield(state, c.attachedTo);
  let zonesOut: Record<string, PlayerZones> | null = null;
  for (const [playerId, zones] of Object.entries(state.zones)) {
    if (!zones.battlefield.some(orphan)) continue;
    const battlefield = zones.battlefield.map((c) => {
      if (!orphan(c)) return c;
      const next = { ...c };
      delete next.attachedTo;
      return next;
    });
    zonesOut = { ...(zonesOut ?? state.zones), [playerId]: { ...zones, battlefield } };
  }
  return zonesOut ? { ...state, zones: zonesOut } : state;
}
