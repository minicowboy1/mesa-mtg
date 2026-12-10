import type { FormatId } from "./formats";
import { CABIN_PHOTO_SLOTS, type DayNight, type DiceRoll, type Designation, type Owner, type Phase, type RoomSettings, type TokenSpec } from "./events";
import type { UndoState } from "./undo";

export const PUBLIC_ZONES = ["battlefield", "graveyard", "exile", "command"] as const;
export type PublicZone = (typeof PUBLIC_ZONES)[number];
export const ZONES = ["library", "hand", "sideboard", ...PUBLIC_ZONES] as const;
export type Zone = (typeof ZONES)[number];

export function isPublicZone(zone: Zone): zone is PublicZone {
  return (PUBLIC_ZONES as readonly string[]).includes(zone);
}

/** Carta a la vista en la mesa. `scryfallId` es null si está boca abajo. */
export interface TableCard {
  id: string;
  ownerId: string;
  scryfallId: string | null;
  faceDown: boolean;
  tapped: boolean;
  /** Cara visible en cartas de dos caras (0 = frente). */
  face: number;
  /** Solo las que no están en cero. +1/+1, −1/−1 y lealtad. */
  counters?: Partial<Record<"plus" | "minus" | "loyalty", number>>;
  /** Solo en fichas (no existen en room_cards; viven en el log). */
  token?: Omit<TokenSpec, "id" | "scryfallId" | "face">;
  /** Solo en el campo: id de la carta (del campo de cualquiera) a la que está anexada (equipo, aura…). */
  attachedTo?: string;
}

/**
 * Lo que todos saben de las cartas de un jugador: conteos de zonas ocultas
 * (biblioteca, mano, sideboard) y las cartas de las zonas públicas.
 */
export interface PlayerZones {
  deckName: string | null;
  library: number;
  hand: number;
  sideboard: number;
  battlefield: TableCard[];
  graveyard: TableCard[];
  exile: TableCard[];
  command: TableCard[];
  /** Sube con cada cambio en zonas ocultas: el dueño vuelve a leer su mano. */
  version: number;
}

export function emptyZones(): PlayerZones {
  return {
    deckName: null,
    library: 0,
    hand: 0,
    sideboard: 0,
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    version: 0,
  };
}

export interface PlayerState {
  userId: string;
  seatIndex: number;
  teamIndex: number | null;
  life: number;
  /** Contadores con nombre libre (Veneno, Energía, Experiencia…). Solo los que no están en 0. */
  counters?: Record<string, number>;
  /** Daño de comandante recibido, por atacante (userId). Se omite si está vacío. */
  commanderDamage?: Record<string, number>;
  /** Cartas que empezaron en su zona de mando (del mazo repartido). Se omite si no hay. */
  commanders?: { id: string; scryfallId: string }[];
  /** Impuesto de comandante por carta de mando (cardId, o GENERIC_COMMANDER). Solo los que no están en 0. */
  commandTax?: Record<string, number>;
  /** Imagen https del tapete, o ausente si usa el paño de color. */
  playmat?: string;
}

export interface TeamState {
  life: number;
}

export interface TurnState {
  /** 0 mientras la partida no ha empezado. */
  number: number;
  active: Owner | null;
  /** Etiqueta opcional de fase; null = no se muestra. */
  phase: Phase | null;
}

/** Fragmento de una línea del log; nombres de jugador y de carta se resuelven al pintar. */
export type LogPart = string | { player: string } | { team: number } | { card: string };

export interface LogEntry {
  seq: number;
  at: string;
  parts: LogPart[];
}

/** Última tirada de dados, para mostrarla en grande unos segundos. */
export interface LastRoll extends DiceRoll {
  seq: number;
  at: string;
  actorId: string;
}

/** Últimas cartas reveladas de una biblioteca, para mostrarlas a la mesa. */
export interface LastReveal {
  seq: number;
  at: string;
  actorId: string;
  /** scryfall_id en orden (la primera es la de arriba). */
  cards: string[];
}

/** Decoración compartida de la cabaña (no es del juego: sobrevive a nuevas partidas). */
export interface CabinState {
  video: { id: string; start: number; by: string; seq: number } | null;
  /** Una por marco (CABIN_PHOTO_SLOTS); null = marco vacío. */
  photos: (string | null)[];
}

export interface GameState {
  /** Último seq aplicado. */
  seq: number;
  hostId: string | null;
  status: "lobby" | "playing";
  format: FormatId;
  settings: RoomSettings;
  rulesNote: string;
  players: Record<string, PlayerState>;
  /** Vida compartida por equipo; solo se usa en formatos con `teamLife`. */
  teams: [TeamState, TeamState];
  /** Zonas por jugador (userId). */
  zones: Record<string, PlayerZones>;
  turn: TurnState;
  lastRoll: LastRoll | null;
  lastReveal: LastReveal | null;
  /** Marcas de mesa: quién es Monarca o tiene la Iniciativa (userId). Solo las que alguien tiene. */
  designations: Partial<Record<Designation, string>>;
  /** Día o noche; null mientras no se haya hecho de día. */
  dayNight: DayNight | null;
  cabin: CabinState;
  /** Acciones recientes que cada jugador puede deshacer (ver undo.ts). */
  undo: Record<string, UndoState>;
  /** Expulsados por el anfitrión que aún no pueden volver (userId). */
  banned: string[];
  log: LogEntry[];
}

export const LOG_LIMIT = 300;
/** Contadores distintos por jugador (evita estados enormes por error o abuso). */
export const MAX_PLAYER_COUNTERS = 12;
export const COUNTER_MAX = 999;
/** Clave del impuesto cuando el jugador no cargó mazo (no se sabe cuál es su comandante). */
export const GENERIC_COMMANDER = "commander";

export function initialGameState(): GameState {
  return {
    seq: 0,
    hostId: null,
    status: "lobby",
    format: "commander",
    settings: { startingLife: 40 },
    rulesNote: "",
    players: {},
    teams: [{ life: 40 }, { life: 40 }],
    zones: {},
    turn: { number: 0, active: null, phase: null },
    lastRoll: null,
    lastReveal: null,
    designations: {},
    dayNight: null,
    cabin: { video: null, photos: Array.from({ length: CABIN_PHOTO_SLOTS }, () => null) },
    undo: {},
    banned: [],
    log: [],
  };
}
