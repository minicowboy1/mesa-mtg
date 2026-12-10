import type { DayNight, Designation, GameEvent, Owner } from "./events";
import { counterKey, counterValue, lifeOf, turnOrder } from "./selectors";
import { isPublicZone, type GameState, type PublicZone, type Zone } from "./state";

// Deshacer sin romper el log append-only: cada acción deshacible deja en
// state.undo[autor] lo necesario para revertirla, y `action.undone { seq }`
// aplica la inversa como un evento más. Las inversas son relativas (restan lo
// que la acción sumó), así que no pisan cambios que otros hicieron después.

export const UNDO_DEPTH = 10;

export interface LifeChange {
  target: Owner;
  delta: number;
}

export type UndoAction =
  | { kind: "life"; target: Owner; delta: number }
  | { kind: "lifeGroup"; changes: LifeChange[] }
  | { kind: "designation"; designation: Designation; from: string | null; to: string | null }
  | { kind: "daynight"; from: DayNight | null; to: DayNight | null }
  | { kind: "commander"; from: string; to: string; amount: number }
  | { kind: "tax"; ownerId: string; cardId: string; delta: number }
  | { kind: "counter"; ownerId: string; name: string; delta: number }
  | { kind: "move"; cardId: string; from: Zone; to: Zone; faceDown: boolean; scryfallId: string | null }
  | { kind: "attach"; cardId: string; from: string | null; to: string | null };

export interface UndoEntry {
  /** seq del evento que se desharía; action.undone lo repite para evitar dobles clics. */
  seq: number;
  action: UndoAction;
}

export interface UndoState {
  stack: UndoEntry[];
  /**
   * Movimiento deshecho cuya vuelta (un card.moved que emite el servidor) aún
   * no llega: cuando llegue no se apila como acción nueva.
   */
  reverting?: { cardId: string; from: Zone; to: Zone; seq: number };
}

export function undoLabel(action: UndoAction): string {
  switch (action.kind) {
    case "life":
      return "el cambio de vida";
    case "lifeGroup":
      return "la vida en grupo";
    case "designation":
      return action.designation === "monarch" ? "el cambio de Monarca" : "el cambio de Iniciativa";
    case "daynight":
      return "el cambio de día/noche";
    case "commander":
      return "el daño de comandante";
    case "tax":
      return "el impuesto de comandante";
    case "counter":
      return `el contador ${action.name}`;
    case "move":
      return "el movimiento de carta";
    case "attach":
      return "la anexión";
  }
}

/** A dónde vuelve una carta al deshacer su movimiento (argumento de move_card). */
export function reverseMoveTarget(action: Extract<UndoAction, { kind: "move" }>): "library_top" | Exclude<Zone, "library"> {
  return action.from === "library" ? "library_top" : action.from;
}

function counterDelta(before: GameState, after: GameState, ownerId: string, name: string): UndoAction | null {
  const owner = before.players[ownerId];
  if (!owner) return null;
  const key = counterKey(owner, name);
  const delta = counterValue(after.players[ownerId]?.counters, key) - counterValue(owner.counters, key);
  return delta === 0 ? null : { kind: "counter", ownerId, name: key, delta };
}

function publicCard(state: GameState, ownerId: string, zone: PublicZone, cardId: string) {
  return state.zones[ownerId]?.[zone].find((c) => c.id === cardId) ?? null;
}

/** Qué deja `event` (ya aplicado: before → after) para poder deshacerlo. */
function undoActionFor(before: GameState, after: GameState, event: GameEvent): UndoAction | null {
  const actor = event.actorId;
  if (actor === null) return null;
  switch (event.type) {
    case "life.adjusted":
    case "life.set": {
      const target = event.payload.target;
      const delta = (lifeOf(after, target) ?? 0) - (lifeOf(before, target) ?? 0);
      return delta === 0 ? null : { kind: "life", target, delta };
    }
    case "life.group": {
      const changes = turnOrder(before)
        .map((target) => ({ target, delta: (lifeOf(after, target) ?? 0) - (lifeOf(before, target) ?? 0) }))
        .filter((c) => c.delta !== 0);
      return changes.length === 0 ? null : { kind: "lifeGroup", changes };
    }
    case "designation.set": {
      const designation = event.payload.kind;
      return {
        kind: "designation",
        designation,
        from: before.designations[designation] ?? null,
        to: after.designations[designation] ?? null,
      };
    }
    case "daynight.set":
      return { kind: "daynight", from: before.dayNight, to: after.dayNight };
    case "commander.damage": {
      const { from, to } = event.payload;
      const amount =
        (after.players[to]?.commanderDamage?.[from] ?? 0) - (before.players[to]?.commanderDamage?.[from] ?? 0);
      return amount === 0 ? null : { kind: "commander", from, to, amount };
    }
    case "commander.tax": {
      const { ownerId, cardId } = event.payload;
      const delta = (after.players[ownerId]?.commandTax?.[cardId] ?? 0) - (before.players[ownerId]?.commandTax?.[cardId] ?? 0);
      return delta === 0 ? null : { kind: "tax", ownerId, cardId, delta };
    }
    case "counter.added":
    case "counter.removed":
    case "counter.set":
      return counterDelta(before, after, event.payload.ownerId, event.payload.name);
    case "player.counter":
      return counterDelta(before, after, actor, event.payload.kind === "poison" ? "Veneno" : "Energía");
    case "card.moved": {
      const { cardId, from, to, scryfallId } = event.payload;
      // Solo movimientos que se vieron en la mesa (entra o sale de una zona pública).
      if (!isPublicZone(from) && !isPublicZone(to)) return null;
      // Una carta ajena que mandé a la mano o biblioteca de su dueño ya no la puedo traer de vuelta.
      if (!isPublicZone(to) && (event.payload.ownerId ?? actor) !== actor) return null;
      const holder = event.payload.fromPlayer ?? actor;
      const previous = isPublicZone(from) ? publicCard(before, holder, from, cardId) : null;
      return {
        kind: "move",
        cardId,
        from,
        to,
        faceDown: previous?.faceDown ?? false,
        scryfallId: scryfallId ?? previous?.scryfallId ?? null,
      };
    }
    case "card.attached": {
      const { cardId } = event.payload;
      const from = publicCard(before, actor, "battlefield", cardId)?.attachedTo ?? null;
      const to = publicCard(after, actor, "battlefield", cardId)?.attachedTo ?? null;
      return { kind: "attach", cardId, from, to };
    }
    default:
      return null;
  }
}

/** Cuántos eventos de la sala puede tardar la vuelta de un movimiento deshecho. */
const REVERT_WINDOW = 50;

/** Tras aplicar un evento que cambió el estado, apila su inversa para el autor. */
export function recordUndo(before: GameState, after: GameState, event: GameEvent): GameState {
  if (event.type === "game.started" || event.type === "room.lobby") return { ...after, undo: {} };
  const actor = event.actorId;
  if (actor === null) return after;
  const action = undoActionFor(before, after, event);
  if (action === null) return after;

  const mine = after.undo[actor] ?? { stack: [] };
  // La vuelta de un movimiento deshecho llega poco después; si nunca llega
  // (falló move_card), la marca caduca para no tragarse un movimiento futuro.
  const back = mine.reverting && event.seq - mine.reverting.seq <= REVERT_WINDOW ? mine.reverting : undefined;
  if (action.kind === "move" && back?.cardId === action.cardId) {
    if (back.from === action.from && back.to === action.to) {
      // Es la vuelta de un movimiento deshecho: no es una acción nueva.
      return { ...after, undo: { ...after.undo, [actor]: { stack: mine.stack } } };
    }
  }
  const stack = [...mine.stack, { seq: event.seq, action }].slice(-UNDO_DEPTH);
  // Otras acciones en el medio (girar, vida…) no borran la marca pendiente.
  const keep = back && !(action.kind === "move" && back.cardId === action.cardId);
  return { ...after, undo: { ...after.undo, [actor]: keep ? { stack, reverting: back } : { stack } } };
}

/** Última acción que `userId` puede deshacer. */
export function lastUndoable(state: GameState, userId: string): UndoEntry | null {
  return state.undo[userId]?.stack.at(-1) ?? null;
}
