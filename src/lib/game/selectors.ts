import { FORMATS } from "./formats";
import type { Owner } from "./events";
import { GENERIC_COMMANDER, type GameState, type PlayerState } from "./state";

export function usesTeamLife(state: GameState): boolean {
  return FORMATS[state.format].teamLife;
}

export function playersBySeat(state: GameState): PlayerState[] {
  return Object.values(state.players).sort((a, b) => a.seatIndex - b.seatIndex);
}

export function teamMembers(state: GameState, teamIndex: number): PlayerState[] {
  return playersBySeat(state).filter((p) => p.teamIndex === teamIndex);
}

/**
 * Anfitrión sentado. Si el anfitrión se quedó solo y pasó a mirar, sigue
 * siéndolo en la sala pero no puede actuar (el servidor exige asiento).
 */
export function isHost(state: GameState, userId: string | null): boolean {
  return userId !== null && state.hostId === userId && Object.hasOwn(state.players, userId);
}

/** El jugador puede tocar esta vida: la suya, la de su equipo, o cualquiera si es anfitrión. */
export function canEditLife(state: GameState, actorId: string | null, target: Owner): boolean {
  if (actorId === null) return false;
  if (isHost(state, actorId)) return true;
  if (target.kind === "player") return target.userId === actorId;
  return state.players[actorId]?.teamIndex === target.teamIndex;
}

export function ownerExists(state: GameState, owner: Owner): boolean {
  if (owner.kind === "player") return Object.hasOwn(state.players, owner.userId);
  return usesTeamLife(state) && teamMembers(state, owner.teamIndex).length > 0;
}

export function isActive(state: GameState, userId: string | null): boolean {
  const active = state.turn.active;
  if (userId === null || active === null) return false;
  if (active.kind === "player") return active.userId === userId;
  return state.players[userId]?.teamIndex === active.teamIndex;
}

export function canControlTurn(state: GameState, actorId: string | null): boolean {
  return state.status === "playing" && (isHost(state, actorId) || isActive(state, actorId));
}

/** Orden de turno: equipos en formatos de equipo, si no jugadores por asiento. */
export function turnOrder(state: GameState): Owner[] {
  if (usesTeamLife(state)) {
    return [0, 1]
      .filter((t) => teamMembers(state, t).length > 0)
      .map((teamIndex) => ({ kind: "team", teamIndex }));
  }
  return playersBySeat(state).map((p) => ({ kind: "player", userId: p.userId }));
}

export function sameOwner(a: Owner | null, b: Owner | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === "player" && b.kind === "player") return a.userId === b.userId;
  if (a.kind === "team" && b.kind === "team") return a.teamIndex === b.teamIndex;
  return false;
}

export function nextOwner(state: GameState, from: Owner | null): Owner | null {
  const order = turnOrder(state);
  if (order.length === 0) return null;
  const index = order.findIndex((o) => sameOwner(o, from));
  return order[(index + 1) % order.length];
}

export function lifeOf(state: GameState, owner: Owner): number | null {
  if (owner.kind === "team") return state.teams[owner.teamIndex]?.life ?? null;
  return state.players[owner.userId]?.life ?? null;
}

/** Anotan daño de comandante quien lo hace, quien lo recibe o el anfitrión. */
export function canTrackCommanderDamage(state: GameState, actorId: string | null, from: string, to: string): boolean {
  if (actorId === null) return false;
  return actorId === from || actorId === to || isHost(state, actorId);
}

/** Total de daño de comandante que ha recibido un jugador (de todos los atacantes). */
export function commanderDamageTotal(player: PlayerState): number {
  return Object.values(player.commanderDamage ?? {}).reduce((sum, n) => sum + n, 0);
}

/** Mayor daño de comandante recibido de un solo atacante (a 21 se suele perder; aquí solo se avisa). */
export function commanderDamageMax(player: PlayerState): number {
  return Math.max(0, ...Object.values(player.commanderDamage ?? {}));
}

/** Contadores de un jugador: los suyos, o cualquiera si es anfitrión (como la vida). */
export function canEditCounters(state: GameState, actorId: string | null, ownerId: string): boolean {
  return actorId !== null && (actorId === ownerId || isHost(state, actorId));
}

/** Nombre ya usado por un contador del jugador, sin distinguir mayúsculas («veneno» = «Veneno»). */
/** Valor de un contador (0 si no está). Solo propiedades propias: «valueOf» no es un contador heredado. */
export function counterValue(counters: Readonly<Record<string, number>> | undefined, key: string): number {
  return counters && Object.hasOwn(counters, key) ? counters[key] : 0;
}

export function counterKey(player: PlayerState, name: string): string {
  const wanted = name.trim().toLocaleLowerCase("es");
  return Object.keys(player.counters ?? {}).find((key) => key.toLocaleLowerCase("es") === wanted) ?? name.trim();
}

/** Cartas de mando a las que se les puede anotar impuesto (o la genérica si no hay mazo). */
export function commanderIds(player: PlayerState): string[] {
  const ids = (player.commanders ?? []).map((c) => c.id);
  return ids.length > 0 ? ids : [GENERIC_COMMANDER];
}
