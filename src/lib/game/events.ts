import { z } from "zod";
import { FORMAT_IDS } from "./formats";

// Cada acción de mesa es un evento del log `game_events`. El servidor garantiza
// el autor (user_id) y el orden (seq); aquí se valida la forma del payload.
// Un evento que no valida se ignora (pero avanza el seq) en todos los clientes.

export const PHASES = ["untap", "upkeep", "draw", "main1", "combat", "main2", "end"] as const;
export type Phase = (typeof PHASES)[number];

export const PHASE_LABELS: Record<Phase, string> = {
  untap: "Enderezar",
  upkeep: "Mantenimiento",
  draw: "Robar",
  main1: "Principal 1",
  combat: "Combate",
  main2: "Principal 2",
  end: "Final",
};

// Siempre un UUID (auth.users): un id como "constructor" o "toString" chocaría
// con propiedades heredadas de los objetos del estado y crearía jugadores fantasma.
const userId = z.guid();
const seatIndex = z.number().int().min(0).max(5);
const teamIndex = z.number().int().min(0).max(1);
const format = z.enum(FORMAT_IDS);
const rulesNote = z.string().max(2000);

export const settingsSchema = z.object({
  startingLife: z.number().int().min(1).max(999),
});
export type RoomSettings = z.infer<typeof settingsSchema>;

const seatInfo = z.object({
  userId,
  seatIndex,
  teamIndex: teamIndex.nullable(),
});
export type SeatInfo = z.infer<typeof seatInfo>;

/** A quién afecta una vida o a quién le toca el turno. */
export const ownerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("player"), userId }),
  z.object({ kind: z.literal("team"), teamIndex }),
]);
export type Owner = z.infer<typeof ownerSchema>;

const cardId = z.string().min(1).max(64);
const counterName = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .refine((name) => name !== "__proto__");
const count = z.number().int().min(0).max(9999);
const zone = z.enum(["library", "hand", "sideboard", "battlefield", "graveyard", "exile", "command"]);
const cardRef = z.object({ id: cardId, scryfallId: cardId });

/** Resumen público de las cartas de un jugador recién repartidas. */
const deckSummary = z.object({
  userId,
  deckName: z.string().max(120).nullable(),
  library: count,
  sideboard: count,
  command: z.array(cardRef).max(20),
});
export type DeckSummary = z.infer<typeof deckSummary>;

export const TOKEN_KINDS = ["creature", "artifact", "enchantment", "land", "other"] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];
export const MANA_COLORS = ["W", "U", "B", "R", "G"] as const;

/** Tirada de dados hecha en el navegador del autor. `rolls` trae cada dado si hay más de uno. */
const diceSchema = z
  .object({
    sides: z.number().int().min(2).max(100),
    result: z.number().int().min(1).max(1000),
    count: z.number().int().min(1).max(10).optional(),
    rolls: z.array(z.number().int().min(1).max(100)).min(1).max(10).optional(),
    label: z.string().trim().max(40).optional(),
  })
  .refine(({ sides, result, count = 1, rolls }) => {
    if (!rolls) return count === 1 && result <= sides;
    return rolls.length === count && rolls.every((r) => r <= sides) && rolls.reduce((a, b) => a + b, 0) === result;
  });
export type DiceRoll = z.infer<typeof diceSchema>;

/** Ficha: genérica (sin scryfallId) o una ficha de Scryfall. Solo existe en el campo. */
const tokenSchema = z.object({
  id: cardId,
  scryfallId: cardId.nullable(),
  name: z.string().trim().min(1).max(60),
  kind: z.enum(TOKEN_KINDS),
  power: z.string().max(5).nullable(),
  toughness: z.string().max(5).nullable(),
  colors: z.array(z.enum(MANA_COLORS)).max(5),
  notes: z.string().max(200),
  /** Cara visible al crearla (copia de una carta de dos caras transformada). */
  face: z.number().int().min(0).max(1).optional(),
});
export type TokenSpec = z.infer<typeof tokenSchema>;

/** Cambios de vida a varios a la vez (Blood Artist, Gray Merchant, Extort…). */
export const LIFE_GROUP_MODES = ["opponents_lose", "drain", "everyone_loses", "everyone_gains"] as const;
export type LifeGroupMode = (typeof LIFE_GROUP_MODES)[number];

/** Marcas de mesa que tiene un solo jugador a la vez. */
export const DESIGNATIONS = ["monarch", "initiative"] as const;
export type Designation = (typeof DESIGNATIONS)[number];
export const DESIGNATION_LABELS: Record<Designation, string> = { monarch: "Monarca", initiative: "Iniciativa" };

export const DAY_NIGHT = ["day", "night"] as const;

/** Marcos de fotos en las paredes de la cabaña. */
export const CABIN_PHOTO_SLOTS = 4;
const imageUrl = z
  .string()
  .max(600)
  .regex(/^https:\/\/\S+$/);
export type DayNight = (typeof DAY_NIGHT)[number];

export const eventPayloadSchemas = {
  // Generados por funciones del servidor.
  "room.created": z.object({ hostId: userId, format, settings: settingsSchema, rulesNote }),
  "room.configured": z.object({
    format,
    settings: settingsSchema,
    rulesNote,
    seats: z.array(seatInfo).max(6),
  }),
  "room.host_changed": z.object({ hostId: userId }),
  "seat.joined": z.object({ seatIndex, teamIndex: teamIndex.nullable() }),
  "seat.left": z.object({}),
  "seat.moved": z.object({ moves: z.array(seatInfo).min(1).max(2) }),
  /** El anfitrión (autor) sacó a `userId` de la sala: de su asiento si `seated`, si no de los espectadores. */
  "room.kicked": z.object({ userId, seated: z.boolean() }),
  /** El anfitrión dejó volver a alguien que había expulsado. */
  "room.readmitted": z.object({ userId }),
  /** El anfitrión volvió al lobby (para cambiar mazos antes de otra partida). */
  "room.lobby": z.object({}),
  "game.started": z.object({
    format,
    settings: settingsSchema,
    seats: z.array(seatInfo).max(6),
    /** Ausente en partidas de la Fase 1. */
    decks: z.array(deckSummary).max(6).optional(),
  }),

  // Cartas (servidor: la biblioteca y la mano nunca viajan en el log).
  "deck.loaded": deckSummary.extend({ format: z.string().max(40).optional() }),
  "cards.drawn": z.object({ count: count.min(1) }),
  "library.shuffled": z.object({ count: count.optional() }),
  /** `candle`: «Scry de vela» (ver la de arriba sin robarla). */
  "library.peeked": z.object({ count, all: z.boolean(), candle: z.boolean().optional() }),
  /** Millear o exiliar desde arriba. `mode` = «Voltear el calcetín» (mitad o toda la biblioteca). */
  "cards.milled": z.object({
    to: z.enum(["graveyard", "exile"]),
    faceDown: z.boolean(),
    mode: z.enum(["half_up", "half_down", "all"]).nullable(),
    cards: z.array(z.object({ id: cardId, scryfallId: cardId.nullable() })).min(1).max(1000),
  }),
  /** Las primeras N de la biblioteca, a la vista de todos (siguen en la biblioteca). */
  "library.revealed": z.object({ cards: z.array(cardRef).min(1).max(60) }),
  /** El dueño acomodó cartas de su biblioteca: cuántas arriba y cuántas al fondo (el orden no se publica). */
  "library.arranged": z.object({ top: count, bottom: count }),
  "card.moved": z.object({
    cardId,
    from: zone,
    to: zone,
    place: z.enum(["top", "bottom"]).nullable(),
    faceDown: z.boolean(),
    /** Solo si la carta queda a la vista. */
    scryfallId: cardId.nullable(),
    /**
     * Dueño de la carta y de qué jugador son las zonas de las que sale y a las
     * que entra (campo ajeno, cementerio o exilio de otro). Si faltan, es el autor.
     */
    ownerId: userId.optional(),
    fromPlayer: userId.optional(),
    toPlayer: userId.optional(),
  }),
  "card.flipped": z.object({ cardId, faceDown: z.boolean(), scryfallId: cardId.nullable() }),
  "mulligan.taken": z.object({ returned: count, drawn: count }),

  // Enviados por los jugadores vía append_event.
  "life.adjusted": z.object({
    target: ownerSchema,
    delta: z
      .number()
      .int()
      .min(-999)
      .max(999)
      .refine((d) => d !== 0),
  }),
  "life.set": z.object({ target: ownerSchema, value: z.number().int().min(-9999).max(9999) }),
  /** `turn` es el número de turno que el autor veía: evita doble pase por clics simultáneos. */
  "turn.passed": z.object({ turn: z.number().int().min(0) }),
  "turn.set": z.object({ to: ownerSchema }),
  "phase.set": z.object({ phase: z.enum(PHASES).nullable() }),
  "card.tapped": z.object({ cardId, tapped: z.boolean() }),
  "cards.untapped_all": z.object({}),
  "card.transformed": z.object({ cardId, face: z.number().int().min(0).max(1) }),
  /** `copyOf`: id de la carta del campo (de cualquiera) que se copió, solo para el log. */
  "token.created": z.object({ tokens: z.array(tokenSchema).min(1).max(20), copyOf: cardId.optional() }),
  "token.removed": z.object({ cardId }),
  "card.counter": z.object({
    cardId,
    kind: z.enum(["plus", "minus", "loyalty"]),
    delta: z
      .number()
      .int()
      .min(-20)
      .max(20)
      .refine((d) => d !== 0),
  }),
  /** Heredado: veneno/energía antes de los contadores con nombre. Se aplica como «Veneno»/«Energía». */
  "player.counter": z.object({
    kind: z.enum(["poison", "energy"]),
    delta: z
      .number()
      .int()
      .min(-20)
      .max(20)
      .refine((d) => d !== 0),
  }),
  /** Contadores de jugador con nombre libre (veneno, energía, experiencia…). */
  "counter.added": z.object({ ownerId: userId, name: counterName, amount: z.number().int().min(1).max(99) }),
  "counter.removed": z.object({ ownerId: userId, name: counterName, amount: z.number().int().min(1).max(99) }),
  "counter.set": z.object({ ownerId: userId, name: counterName, amount: z.number().int().min(0).max(999) }),
  "dice.rolled": diceSchema,
  /** Deshace la última acción propia; `seq` es el del evento deshecho (ver undo.ts). */
  "action.undone": z.object({ seq: z.number().int().min(1) }),
  /** Daño de comandante de `from` a `to`. Negativo para corregir. Solo se anota: nadie pierde a 21. */
  "commander.damage": z.object({
    from: userId,
    to: userId,
    amount: z
      .number()
      .int()
      .min(-99)
      .max(99)
      .refine((d) => d !== 0),
  }),
  /** Anexa una carta propia del campo a otra del campo (de cualquiera); `to: null` la suelta. */
  "card.attached": z.object({ cardId, to: cardId.nullable() }),
  /** Impuesto de comandante de una carta de mando del dueño (`cardId`, o "commander" si no cargó mazo). Solo se anota. */
  "commander.tax": z.object({
    ownerId: userId,
    cardId,
    delta: z
      .number()
      .int()
      .min(-20)
      .max(20)
      .refine((d) => d !== 0),
  }),
  /**
   * Vida de varios a la vez, pedida por un jugador sentado: «cada oponente pierde X»,
   * «drenar X» (cada oponente pierde X y el autor gana lo perdido), «todos pierden/ganan X».
   */
  "life.group": z.object({ mode: z.enum(LIFE_GROUP_MODES), amount: z.number().int().min(1).max(99) }),
  /** Quién tiene la marca (Monarca, Iniciativa); `holder: null` la quita de la mesa. */
  "designation.set": z.object({ kind: z.enum(DESIGNATIONS), holder: userId.nullable() }),
  /** Día o noche de la mesa; null = todavía no se ha hecho de día. */
  "daynight.set": z.object({ value: z.enum(DAY_NIGHT).nullable() }),
  "playmat.set": z.object({ url: imageUrl.nullable() }),
  /** Video de YouTube en la tele de la cabaña; cada quien lo reproduce en su navegador. null lo quita. */
  "cabin.video": z.object({
    videoId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{11}$/)
      .nullable(),
    start: z.number().int().min(0).max(86_400).optional(),
  }),
  /** Foto (imagen https) en uno de los marcos de la cabaña; null la descuelga. */
  "cabin.photo": z.object({
    slot: z
      .number()
      .int()
      .min(0)
      .max(CABIN_PHOTO_SLOTS - 1),
    url: imageUrl.nullable(),
  }),
} as const;

type PayloadSchemas = typeof eventPayloadSchemas;
export type EventType = keyof PayloadSchemas;
export type EventPayload<T extends EventType> = z.infer<PayloadSchemas[T]>;

/** Eventos que envían los jugadores con append_event (el servidor solo bloquea los suyos). */
export const CLIENT_EVENT_TYPES = [
  "life.adjusted",
  "life.set",
  "turn.passed",
  "turn.set",
  "phase.set",
  "card.tapped",
  "cards.untapped_all",
  "card.transformed",
  "token.created",
  "token.removed",
  "card.counter",
  "playmat.set",
  "commander.damage",
  "commander.tax",
  "counter.added",
  "counter.removed",
  "counter.set",
  "dice.rolled",
  "action.undone",
  "card.attached",
  "life.group",
  "designation.set",
  "daynight.set",
  "cabin.video",
  "cabin.photo",
] as const satisfies readonly EventType[];
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

export interface EventMeta {
  seq: number;
  /** Autor real (auth.uid() en el servidor). null si su cuenta fue borrada. */
  actorId: string | null;
  createdAt: string;
}

export type GameEvent = {
  [T in EventType]: EventMeta & { type: T; payload: EventPayload<T> };
}[EventType];

/** Fila tal como llega de Postgres / Realtime. */
export interface EventRow {
  seq: number;
  user_id: string | null;
  type: string;
  payload: unknown;
  created_at: string;
}

function isEventType(type: string): type is EventType {
  return Object.prototype.hasOwnProperty.call(eventPayloadSchemas, type);
}

export function parseEvent(row: EventRow): GameEvent | null {
  if (!isEventType(row.type)) return null;
  const result = eventPayloadSchemas[row.type].safeParse(row.payload);
  if (!result.success) return null;
  return {
    seq: row.seq,
    actorId: row.user_id,
    createdAt: row.created_at,
    type: row.type,
    payload: result.data,
  } as GameEvent;
}
