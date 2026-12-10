import { applyAttach, attachedPart, canAttach, pruneAttachments, setAttachment } from "./attachments";
import { applyCardEvent, applyDeckLoaded, releaseCards, zonesForGameStart } from "./cards";
import { FORMATS } from "./formats";
import {
  DESIGNATION_LABELS,
  PHASE_LABELS,
  parseEvent,
  type DayNight,
  type DiceRoll,
  type LifeGroupMode,
  type EventRow,
  type GameEvent,
  type Owner,
  type SeatInfo,
} from "./events";
import {
  canControlTurn,
  canEditCounters,
  canEditLife,
  canTrackCommanderDamage,
  commanderIds,
  counterKey,
  counterValue,
  lifeOf,
  nextOwner,
  ownerExists,
  playersBySeat,
  sameOwner,
  turnOrder,
  usesTeamLife,
} from "./selectors";
import { recordUndo, undoLabel, type LifeChange, type UndoEntry } from "./undo";
import {
  COUNTER_MAX,
  LOG_LIMIT,
  MAX_PLAYER_COUNTERS,
  emptyZones,
  type GameState,
  type LogPart,
  type PlayerState,
} from "./state";

// Reducer puro y determinista: dado el mismo log, todos los clientes llegan al
// mismo estado. Un evento no permitido (p. ej. tocar la vida de otro sin ser
// anfitrión) es un no-op idéntico en todas partes. No hay reglas de Magic aquí.

export function applyEventRow(state: GameState, row: EventRow): GameState {
  if (row.seq !== state.seq + 1) {
    throw new Error(`Evento fuera de orden: se esperaba seq ${state.seq + 1} y llegó ${row.seq}`);
  }
  const event = parseEvent(row);
  const advanced: GameState = { ...state, seq: row.seq };
  if (event === null) return advanced;
  return applyEvent(advanced, event);
}

function withLog(state: GameState, event: GameEvent, parts: LogPart[]): GameState {
  const log = [...state.log, { seq: event.seq, at: event.createdAt, parts }];
  return { ...state, log: log.length > LOG_LIMIT ? log.slice(log.length - LOG_LIMIT) : log };
}

function ownerPart(owner: Owner): LogPart {
  return owner.kind === "player" ? { player: owner.userId } : { team: owner.teamIndex };
}

function signed(delta: number): string {
  return delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
}

/** `life` no nulo = empieza una partida: vida, contadores y daño de comandante vuelven al inicio. */
function seatPlayers(state: GameState, seats: SeatInfo[], life: number | null): Record<string, PlayerState> {
  const fresh = life !== null;
  const players: Record<string, PlayerState> = {};
  for (const seat of seats) {
    const previous = state.players[seat.userId];
    players[seat.userId] = {
      userId: seat.userId,
      seatIndex: seat.seatIndex,
      teamIndex: seat.teamIndex,
      life: life ?? previous?.life ?? state.settings.startingLife,
      ...(!fresh && previous?.counters ? { counters: previous.counters } : {}),
      ...(!fresh && previous?.commanderDamage ? { commanderDamage: previous.commanderDamage } : {}),
      ...(!fresh && previous?.commanders ? { commanders: previous.commanders } : {}),
      ...(!fresh && previous?.commandTax ? { commandTax: previous.commandTax } : {}),
      ...(previous?.playmat ? { playmat: previous.playmat } : {}),
    };
  }
  return players;
}

function setLife(state: GameState, target: Owner, life: number): GameState {
  if (target.kind === "team") {
    const teams: GameState["teams"] = [...state.teams];
    teams[target.teamIndex] = { life };
    return { ...state, teams };
  }
  const player = state.players[target.userId];
  return { ...state, players: { ...state.players, [target.userId]: { ...player, life } } };
}

/** Quita a `userId` de la mesa (se levantó o lo expulsaron). */
function unseat(state: GameState, userId: string): GameState {
  const players = { ...state.players };
  delete players[userId];
  // Sus cartas salen de la mesa (el servidor ya las borró) y lo ajeno que controlaba vuelve a su dueño.
  const zones = { ...releaseCards(state, userId).zones };
  delete zones[userId];
  const current = state.turn.active;
  // Si se va quien tenía el turno, pasa al siguiente sin sumar número de turno.
  const hadTurn = current?.kind === "player" && current.userId === userId;
  const candidate = hadTurn ? nextOwner(state, current) : current;
  // Las marcas que tenía (Monarca, Iniciativa) quedan libres.
  const designations = Object.fromEntries(Object.entries(state.designations).filter(([, holder]) => holder !== userId));
  // Sin deshacer pendiente: si vuelve a sentarse, empieza de cero.
  const undo = { ...state.undo };
  delete undo[userId];
  return normalizeTurn({ ...state, players, zones, designations, undo, turn: { ...state.turn, active: candidate } });
}

/** Tras cambios de asientos o formato, el turno debe apuntar a alguien que exista. */
function normalizeTurn(state: GameState): GameState {
  const active = state.turn.active;
  if (active === null) return state;
  if (ownerExists(state, active) && (active.kind === "team") === usesTeamLife(state)) return state;
  return { ...state, turn: { ...state.turn, active: turnOrder(state)[0] ?? null } };
}

function changeLife(state: GameState, event: GameEvent, target: Owner, to: number): GameState {
  if (state.status !== "playing") return state;
  if (!ownerExists(state, target) || !canEditLife(state, event.actorId, target)) return state;
  const from = lifeOf(state, target);
  if (from === null || from === to) return state;

  const parts: LogPart[] = [ownerPart(target), `: vida ${from} → ${to} (${signed(to - from)})`];
  const isOwnChange = target.kind === "player" && target.userId === event.actorId;
  if (!isOwnChange && event.actorId !== null) parts.push(" · por ", { player: event.actorId });
  return withLog(setLife(state, target, to), event, parts);
}

function changeCounter(
  state: GameState,
  event: GameEvent,
  ownerId: string,
  name: string,
  compute: (before: number) => number,
): GameState {
  const owner = state.players[ownerId];
  if (state.status !== "playing" || !owner || !canEditCounters(state, event.actorId, ownerId)) return state;
  const key = counterKey(owner, name);
  const before = counterValue(owner.counters, key);
  const after = Math.max(0, Math.min(COUNTER_MAX, compute(before)));
  if (after === before) return state;
  const counters = { ...owner.counters };
  if (before === 0 && Object.keys(counters).length >= MAX_PLAYER_COUNTERS) return state;
  if (after === 0) delete counters[key];
  else counters[key] = after;
  const next: PlayerState = { ...owner, counters };
  if (Object.keys(counters).length === 0) delete next.counters;

  let parts: LogPart[];
  if (before === 0) parts = [{ player: ownerId }, ` añadió el contador ${key}: ${after}`];
  else if (after === 0) parts = [{ player: ownerId }, ` quitó el contador ${key} (tenía ${before})`];
  else parts = [{ player: ownerId }, `: ${key} ${before} → ${after} (${signed(after - before)})`];
  if (event.actorId !== null && event.actorId !== ownerId) parts.push(" · por ", { player: event.actorId });
  return withLog({ ...state, players: { ...state.players, [ownerId]: next } }, event, parts);
}

/** Deja el impuesto de `cardId` en `value` (0 lo quita). */
function withTax(state: GameState, owner: PlayerState, cardId: string, value: number): GameState {
  const commandTax = { ...owner.commandTax, [cardId]: value };
  if (value === 0) delete commandTax[cardId];
  const next: PlayerState = { ...owner, commandTax };
  if (Object.keys(commandTax).length === 0) delete next.commandTax;
  return { ...state, players: { ...state.players, [owner.userId]: next } };
}

/** «impuesto de [carta]», o «de su comandante» si no se sabe cuál es. */
function taxParts(owner: PlayerState, cardId: string): LogPart[] {
  const card = owner.commanders?.find((c) => c.id === cardId);
  return card ? [" de ", { card: card.scryfallId }] : [" de su comandante"];
}

/** Vida o equipo del jugador (según el formato). */
function ownerOf(state: GameState, userId: string): Owner | null {
  const player = state.players[userId];
  if (!player) return null;
  if (!usesTeamLife(state)) return { kind: "player", userId };
  return player.teamIndex === null ? null : { kind: "team", teamIndex: player.teamIndex };
}

/** Cuánto cambia la vida de cada uno en un `life.group` (sin los que quedan igual). */
export function lifeGroupChanges(state: GameState, actorId: string, mode: LifeGroupMode, amount: number): LifeChange[] {
  const mine = ownerOf(state, actorId);
  if (mine === null) return [];
  const everyone = turnOrder(state);
  const opponents = everyone.filter((o) => !sameOwner(o, mine));
  switch (mode) {
    case "opponents_lose":
      return opponents.map((target) => ({ target, delta: -amount }));
    case "drain":
      if (opponents.length === 0) return [];
      return [...opponents.map((target) => ({ target, delta: -amount })), { target: mine, delta: amount * opponents.length }];
    case "everyone_loses":
      return everyone.map((target) => ({ target, delta: -amount }));
    case "everyone_gains":
      return everyone.map((target) => ({ target, delta: amount }));
  }
}

const LIFE_GROUP_TEXT: Record<LifeGroupMode, (n: number) => string> = {
  opponents_lose: (n) => ` hizo que cada oponente pierda ${n} de vida`,
  drain: (n) => ` drenó ${n} a cada oponente`,
  everyone_loses: (n) => ` hizo que todos pierdan ${n} de vida`,
  everyone_gains: (n) => ` hizo que todos ganen ${n} de vida`,
};

/** Aplica los cambios y deja en el log «(Luis 40 → 37, Bea 40 → 37)». */
function applyLifeChanges(state: GameState, changes: LifeChange[], parts: LogPart[]): { state: GameState; parts: LogPart[] } {
  let next = state;
  const detail: LogPart[] = [];
  for (const { target, delta } of changes) {
    const from = lifeOf(next, target);
    if (from === null) continue;
    next = setLife(next, target, from + delta);
    detail.push(detail.length === 0 ? " (" : ", ", ownerPart(target), ` ${from} → ${from + delta}`);
  }
  return { state: next, parts: detail.length === 0 ? parts : [...parts, ...detail, ")"] };
}

const DAY_NIGHT_LABELS: Record<DayNight, string> = { day: "de día", night: "de noche" };

/** «tiró 2d6: 3 + 5 = 8», «lanzó una moneda: cara». */
export function diceText(roll: DiceRoll): string {
  const count = roll.count ?? 1;
  const label = roll.label ? ` (${roll.label})` : "";
  if (roll.sides === 2 && count === 1) return ` lanzó una moneda${label}: ${coinFace(roll.result)}`;
  const dice = count === 1 ? `un d${roll.sides}` : `${count}d${roll.sides}`;
  const detail = roll.rolls && roll.rolls.length > 1 ? `${roll.rolls.join(" + ")} = ${roll.result}` : String(roll.result);
  return ` tiró ${dice}${label}: ${detail}`;
}

export function coinFace(result: number): string {
  return result === 1 ? "cara" : "cruz";
}

function applyEvent(state: GameState, event: GameEvent): GameState {
  if (event.type === "action.undone") return pruneAttachments(applyUndo(state, event, event.payload.seq));
  const next = applyAction(state, event);
  // Lo anexado a una carta que dejó el campo queda suelto.
  return next === state ? state : recordUndo(state, pruneAttachments(next), event);
}

/** Aplica la inversa de la última acción del autor si `seq` es esa acción. */
function applyUndo(state: GameState, event: GameEvent, seq: number): GameState {
  const actor = event.actorId;
  if (actor === null || state.status !== "playing") return state;
  const mine = state.undo[actor];
  const entry: UndoEntry | undefined = mine?.stack.at(-1);
  if (!mine || !entry || entry.seq !== seq) return state;
  const popped: GameState = { ...state, undo: { ...state.undo, [actor]: { stack: mine.stack.slice(0, -1) } } };
  const parts: LogPart[] = [{ player: actor }, ` deshizo ${undoLabel(entry.action)}`];
  const action = entry.action;

  switch (action.kind) {
    case "life": {
      const from = lifeOf(popped, action.target);
      if (from === null || !canEditLife(popped, actor, action.target)) return popped;
      const to = from - action.delta;
      const isOwn = action.target.kind === "player" && action.target.userId === actor;
      if (!isOwn) parts.push(" de ", ownerPart(action.target));
      parts.push(` (vida ${from} → ${to})`);
      return withLog(setLife(popped, action.target, to), event, parts);
    }

    case "lifeGroup": {
      const reverse = action.changes
        .filter((c) => ownerExists(popped, c.target))
        .map((c) => ({ target: c.target, delta: -c.delta }));
      if (reverse.length === 0) return popped;
      const applied = applyLifeChanges(popped, reverse, parts);
      return withLog(applied.state, event, applied.parts);
    }

    case "designation": {
      if ((popped.designations[action.designation] ?? null) !== action.to) return popped;
      const back = action.from !== null && action.from in popped.players ? action.from : null;
      const designations = { ...popped.designations };
      if (back === null) delete designations[action.designation];
      else designations[action.designation] = back;
      if (back !== null) parts.push(" (vuelve a ", { player: back }, ")");
      return withLog({ ...popped, designations }, event, parts);
    }

    case "daynight": {
      if (popped.dayNight !== action.to) return popped;
      return withLog({ ...popped, dayNight: action.from }, event, parts);
    }

    case "commander": {
      const target = popped.players[action.to];
      if (!target) return popped;
      const from = target.commanderDamage?.[action.from] ?? 0;
      const to = Math.max(0, Math.min(999, from - action.amount));
      const commanderDamage = { ...target.commanderDamage, [action.from]: to };
      if (to === 0) delete commanderDamage[action.from];
      const next: PlayerState = { ...target, commanderDamage };
      if (Object.keys(commanderDamage).length === 0) delete next.commanderDamage;
      parts.push(" de ", { player: action.from }, " a ", { player: action.to }, ` (${from} → ${to})`);
      return withLog({ ...popped, players: { ...popped.players, [action.to]: next } }, event, parts);
    }

    case "tax": {
      const owner = popped.players[action.ownerId];
      if (!owner) return popped;
      const from = owner.commandTax?.[action.cardId] ?? 0;
      const to = Math.max(0, Math.min(COUNTER_MAX, from - action.delta));
      if (action.ownerId !== actor) parts.push(" a ", { player: action.ownerId });
      parts.push(` (${from} → ${to})`);
      return withLog(withTax(popped, owner, action.cardId, to), event, parts);
    }

    case "counter": {
      const owner = popped.players[action.ownerId];
      if (!owner) return popped;
      const from = counterValue(owner.counters, action.name);
      const to = Math.max(0, Math.min(COUNTER_MAX, from - action.delta));
      const counters = { ...owner.counters, [action.name]: to };
      if (to === 0) delete counters[action.name];
      const next: PlayerState = { ...owner, counters };
      if (Object.keys(counters).length === 0) delete next.counters;
      if (action.ownerId !== actor) parts.push(" de ", { player: action.ownerId });
      parts.push(` (${from} → ${to})`);
      return withLog({ ...popped, players: { ...popped.players, [action.ownerId]: next } }, event, parts);
    }

    case "move": {
      // La carta vuelve con un card.moved del servidor que pide el mismo cliente.
      const reverting = { cardId: action.cardId, from: action.to, to: action.from, seq: event.seq };
      const undo = { ...popped.undo, [actor]: { ...popped.undo[actor], reverting } };
      if (action.scryfallId && !action.faceDown) parts.splice(1, 1, " deshizo el movimiento de ", { card: action.scryfallId });
      return withLog({ ...popped, undo }, event, parts);
    }

    case "attach": {
      const card = popped.zones[actor]?.battlefield.find((c) => c.id === action.cardId);
      if (!card || (card.attachedTo ?? null) !== action.to) return popped;
      // Vuelve al anfitrión anterior si sigue en el campo; si no, queda suelta.
      // canAttach: si mientras tanto le anexaron otra carta, no puede quedar anexada (nada de cadenas).
      const to = action.from && canAttach(popped, actor, card.id, action.from) ? action.from : null;
      parts.push(" de ", attachedPart(card));
      return withLog(setAttachment(popped, actor, card.id, to), event, parts);
    }
  }
}

function applyAction(state: GameState, event: GameEvent): GameState {
  const actor = event.actorId;

  switch (event.type) {
    case "action.undone":
      return state;

    case "room.created": {
      const { hostId, format, settings, rulesNote } = event.payload;
      const next: GameState = {
        ...state,
        hostId,
        format,
        settings,
        rulesNote,
        teams: [{ life: settings.startingLife }, { life: settings.startingLife }],
      };
      return withLog(next, event, [{ player: hostId }, ` creó la mesa · ${FORMATS[format].name}`]);
    }

    case "room.configured": {
      const { format, settings, rulesNote, seats } = event.payload;
      const next = normalizeTurn({ ...state, format, settings, rulesNote, players: seatPlayers(state, seats, null) });
      const parts: LogPart[] = [`Mesa configurada: ${FORMATS[format].name} · vida ${settings.startingLife}`];
      if (actor !== null) parts.push(" · por ", { player: actor });
      return withLog(next, event, parts);
    }

    case "room.host_changed":
      return withLog({ ...state, hostId: event.payload.hostId }, event, [
        { player: event.payload.hostId },
        " ahora es anfitrión",
      ]);

    case "seat.joined": {
      if (actor === null) return state;
      const player: PlayerState = {
        userId: actor,
        seatIndex: event.payload.seatIndex,
        teamIndex: event.payload.teamIndex,
        life: state.players[actor]?.life ?? state.settings.startingLife,
      };
      const zones = { ...state.zones, [actor]: state.zones[actor] ?? emptyZones() };
      const next = { ...state, players: { ...state.players, [actor]: player }, zones };
      return withLog(next, event, [{ player: actor }, " se sentó a la mesa"]);
    }

    case "seat.left": {
      if (actor === null || !(actor in state.players)) return state;
      return withLog(unseat(state, actor), event, [{ player: actor }, " se levantó de la mesa"]);
    }

    case "room.kicked": {
      const { userId, seated } = event.payload;
      const banned = state.banned.includes(userId) ? state.banned : [...state.banned, userId];
      const base = { ...state, banned };
      const next = userId in state.players ? unseat(base, userId) : base;
      const where = seated ? " de la mesa" : " de la sala (miraba)";
      const parts: LogPart[] =
        actor !== null
          ? [{ player: actor }, " expulsó a ", { player: userId }, where]
          : ["Se expulsó a ", { player: userId }, where];
      return withLog(next, event, parts);
    }

    case "room.readmitted": {
      const { userId } = event.payload;
      const next = { ...state, banned: state.banned.filter((id) => id !== userId) };
      const parts: LogPart[] =
        actor !== null
          ? [{ player: actor }, " dejó volver a ", { player: userId }]
          : [{ player: userId }, " puede volver a la sala"];
      return withLog(next, event, parts);
    }

    case "seat.moved": {
      const players = { ...state.players };
      for (const move of event.payload.moves) {
        const player = players[move.userId];
        if (player) players[move.userId] = { ...player, seatIndex: move.seatIndex, teamIndex: move.teamIndex };
      }
      const [first, second] = event.payload.moves;
      const parts: LogPart[] = second
        ? [{ player: first.userId }, " y ", { player: second.userId }, " cambiaron de asiento"]
        : [{ player: first.userId }, " cambió de asiento"];
      return withLog(normalizeTurn({ ...state, players }), event, parts);
    }

    case "game.started": {
      const { format, settings, seats, decks } = event.payload;
      const players = seatPlayers(state, seats, settings.startingLife);
      for (const deck of decks ?? []) {
        const player = players[deck.userId];
        if (player && deck.command.length > 0) players[deck.userId] = { ...player, commanders: deck.command };
      }
      const seated: GameState = { ...state, players };
      const base: GameState = {
        ...seated,
        status: "playing",
        format,
        settings,
        teams: [{ life: settings.startingLife }, { life: settings.startingLife }],
        zones: zonesForGameStart(seated, decks),
        designations: {},
        dayNight: null,
      };
      const first = turnOrder(base)[0] ?? null;
      const next: GameState = { ...base, turn: { number: 1, active: first, phase: null } };
      const parts: LogPart[] = [`Empieza la partida · ${FORMATS[format].name} · vida ${settings.startingLife}`];
      if (first !== null) parts.push(" · empieza ", ownerPart(first));
      return withLog(next, event, parts);
    }

    case "life.adjusted": {
      const { target, delta } = event.payload;
      const current = lifeOf(state, target);
      if (current === null) return state;
      return changeLife(state, event, target, current + delta);
    }

    case "life.set":
      return changeLife(state, event, event.payload.target, event.payload.value);

    case "life.group": {
      // Cualquier jugador sentado: la mesa confía en quien lo pide y queda en el log (como en TTS).
      if (actor === null || state.status !== "playing" || !(actor in state.players)) return state;
      const { mode, amount } = event.payload;
      const changes = lifeGroupChanges(state, actor, mode, amount);
      if (changes.length === 0) return state;
      const applied = applyLifeChanges(state, changes, [{ player: actor }, LIFE_GROUP_TEXT[mode](amount)]);
      return withLog(applied.state, event, applied.parts);
    }

    case "designation.set": {
      const { kind, holder } = event.payload;
      if (actor === null || state.status !== "playing" || !(actor in state.players)) return state;
      if (holder !== null && !(holder in state.players)) return state;
      const current = state.designations[kind] ?? null;
      if (current === holder) return state;
      const designations = { ...state.designations };
      if (holder === null) delete designations[kind];
      else designations[kind] = holder;
      const label = DESIGNATION_LABELS[kind];
      let parts: LogPart[];
      if (holder === null) parts = [{ player: actor }, ` quitó la marca de ${label}`];
      else {
        parts = [{ player: holder }, kind === "monarch" ? " ahora es el Monarca" : " tomó la Iniciativa"];
        if (actor !== holder) parts.push(" · por ", { player: actor });
      }
      return withLog({ ...state, designations }, event, parts);
    }

    case "daynight.set": {
      const value = event.payload.value;
      if (actor === null || state.status !== "playing" || !(actor in state.players)) return state;
      if (value === state.dayNight) return state;
      const parts: LogPart[] =
        value === null
          ? [{ player: actor }, " quitó el día/noche de la mesa"]
          : [{ player: actor }, `: ahora es ${DAY_NIGHT_LABELS[value]}`];
      return withLog({ ...state, dayNight: value }, event, parts);
    }

    case "turn.passed": {
      if (actor === null || !canControlTurn(state, actor) || event.payload.turn !== state.turn.number) return state;
      const to = nextOwner(state, state.turn.active);
      if (to === null) return state;
      const number = state.turn.number + 1;
      const next: GameState = {
        ...state,
        turn: { number, active: to, phase: state.turn.phase === null ? null : "untap" },
      };
      return withLog(next, event, [{ player: actor }, ` pasó el turno · turno ${number}: `, ownerPart(to)]);
    }

    case "turn.set": {
      const to = event.payload.to;
      if (actor === null || !canControlTurn(state, actor) || !ownerExists(state, to)) return state;
      if ((to.kind === "team") !== usesTeamLife(state)) return state;
      const next: GameState = { ...state, turn: { ...state.turn, active: to } };
      return withLog(next, event, [{ player: actor }, " dio el turno a ", ownerPart(to)]);
    }

    case "room.lobby": {
      if (actor === null || actor !== state.hostId) return state;
      const next: GameState = {
        ...state,
        status: "lobby",
        turn: { number: 0, active: null, phase: null },
        designations: {},
        dayNight: null,
      };
      return withLog(next, event, [{ player: actor }, " volvió al lobby: elijan mazo y empiecen de nuevo"]);
    }

    case "deck.loaded":
      return applyDeckLoaded(state, event, event.payload, withLog);

    case "cards.drawn":
    case "library.shuffled":
    case "library.peeked":
    case "cards.milled":
    case "library.revealed":
    case "library.arranged":
    case "card.moved":
    case "card.flipped":
    case "mulligan.taken":
    case "card.tapped":
    case "cards.untapped_all":
    case "card.transformed":
    case "token.created":
    case "token.removed":
    case "card.counter":
      return applyCardEvent(state, event, withLog) ?? state;

    case "player.counter": {
      const name = event.payload.kind === "poison" ? "Veneno" : "Energía";
      return actor === null ? state : changeCounter(state, event, actor, name, (n) => n + event.payload.delta);
    }

    case "counter.added":
      return changeCounter(state, event, event.payload.ownerId, event.payload.name, (n) => n + event.payload.amount);

    case "counter.removed":
      return changeCounter(state, event, event.payload.ownerId, event.payload.name, (n) => n - event.payload.amount);

    case "counter.set":
      return changeCounter(state, event, event.payload.ownerId, event.payload.name, () => event.payload.amount);

    case "commander.damage": {
      const { from, to, amount } = event.payload;
      if (actor === null || state.status !== "playing" || from === to || !(from in state.players)) return state;
      const target = state.players[to];
      if (!target || !canTrackCommanderDamage(state, actor, from, to)) return state;
      const before = target.commanderDamage?.[from] ?? 0;
      const after = Math.max(0, Math.min(999, before + amount));
      if (after === before) return state;
      const commanderDamage = { ...target.commanderDamage, [from]: after };
      if (after === 0) delete commanderDamage[from];
      const next: PlayerState = { ...target, commanderDamage };
      if (Object.keys(commanderDamage).length === 0) delete next.commanderDamage;
      const parts: LogPart[] =
        after > before
          ? [{ player: from }, ` le hizo ${after - before} de daño de comandante a `, { player: to }, ` (total ${after})`]
          : [{ player: to }, `: daño de comandante de `, { player: from }, ` ${before} → ${after} (${signed(after - before)})`];
      if (actor !== from) parts.push(" · por ", { player: actor });
      return withLog({ ...state, players: { ...state.players, [to]: next } }, event, parts);
    }

    case "commander.tax": {
      const { ownerId, cardId, delta } = event.payload;
      const owner = state.players[ownerId];
      if (state.status !== "playing" || !owner || !canEditCounters(state, actor, ownerId)) return state;
      if (!commanderIds(owner).includes(cardId)) return state;
      const before = owner.commandTax?.[cardId] ?? 0;
      const after = Math.max(0, Math.min(COUNTER_MAX, before + delta));
      if (after === before) return state;
      const parts: LogPart[] = [
        { player: ownerId },
        ": impuesto",
        ...taxParts(owner, cardId),
        ` ${before} → ${after} (${signed(after - before)})`,
      ];
      if (actor !== null && actor !== ownerId) parts.push(" · por ", { player: actor });
      return withLog(withTax(state, owner, cardId, after), event, parts);
    }

    case "dice.rolled": {
      if (actor === null || !(actor in state.players)) return state;
      const lastRoll = { ...event.payload, seq: event.seq, at: event.createdAt, actorId: actor };
      return withLog({ ...state, lastRoll }, event, [{ player: actor }, diceText(event.payload)]);
    }

    case "card.attached":
      return applyAttach(state, event, withLog);

    case "playmat.set": {
      if (actor === null) return state;
      const player = state.players[actor];
      if (!player) return state;
      const url = event.payload.url;
      const next = { ...player };
      if (url) next.playmat = url;
      else delete next.playmat;
      return { ...state, players: { ...state.players, [actor]: next } };
    }

    case "cabin.video": {
      // Cualquier jugador sentado, en el lobby o jugando: la cabaña es de la mesa.
      if (actor === null || !(actor in state.players)) return state;
      const { videoId, start = 0 } = event.payload;
      if (videoId === null) {
        if (state.cabin.video === null) return state;
        return withLog({ ...state, cabin: { ...state.cabin, video: null } }, event, [{ player: actor }, " apagó la tele"]);
      }
      const video = { id: videoId, start, by: actor, seq: event.seq };
      return withLog({ ...state, cabin: { ...state.cabin, video } }, event, [{ player: actor }, " puso un video en la tele"]);
    }

    case "cabin.photo": {
      if (actor === null || !(actor in state.players)) return state;
      const { slot, url } = event.payload;
      if ((state.cabin.photos[slot] ?? null) === url) return state;
      const photos = [...state.cabin.photos];
      photos[slot] = url;
      const parts: LogPart[] = [{ player: actor }, url ? ` colgó una foto en el marco ${slot + 1}` : ` descolgó la foto del marco ${slot + 1}`];
      return withLog({ ...state, cabin: { ...state.cabin, photos } }, event, parts);
    }

    case "phase.set": {
      if (state.status !== "playing" || actor === null || !(actor in state.players)) return state;
      const phase = event.payload.phase;
      if (phase === state.turn.phase) return state;
      const next: GameState = { ...state, turn: { ...state.turn, phase } };
      return withLog(next, event, [
        { player: actor },
        phase === null ? " ocultó la fase" : ` → fase: ${PHASE_LABELS[phase]}`,
      ]);
    }
  }
}

export function reduceEvents(state: GameState, rows: EventRow[]): GameState {
  return rows.reduce(applyEventRow, state);
}

/** Útil para la UI: jugadores en orden de asiento empezando por `userId`. */
export function seatsFrom(state: GameState, userId: string | null): PlayerState[] {
  const ordered = playersBySeat(state);
  const index = ordered.findIndex((p) => p.userId === userId);
  return index <= 0 ? ordered : [...ordered.slice(index), ...ordered.slice(0, index)];
}
