import type { DeckSummary, EventPayload, GameEvent } from "./events";
import {
  emptyZones,
  isPublicZone,
  type GameState,
  type LogPart,
  type PlayerZones,
  type PublicZone,
  type TableCard,
  type Zone,
} from "./state";

// Parte del reducer que maneja cartas. El servidor ya validó dueño y zona de
// origen (room_cards); aquí solo se refleja lo público. Giros y caras son
// eventos de cliente: se aceptan solo si la carta es del autor.

type LogFn = (state: GameState, event: GameEvent, parts: LogPart[]) => GameState;

const FROM: Record<Zone, string> = {
  library: "de la biblioteca",
  hand: "de la mano",
  sideboard: "del sideboard",
  battlefield: "del campo",
  graveyard: "del cementerio",
  exile: "del exilio",
  command: "de la zona de mando",
};

const TO: Record<Zone, string> = {
  library: "a la biblioteca",
  hand: "a la mano",
  sideboard: "al sideboard",
  battlefield: "al campo",
  graveyard: "al cementerio",
  exile: "al exilio",
  command: "a la zona de mando",
};

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many.replace("#", String(n));
}

export function zonesOf(state: GameState, userId: string): PlayerZones {
  return state.zones[userId] ?? emptyZones();
}

function withZones(state: GameState, userId: string, zones: PlayerZones): GameState {
  return { ...state, zones: { ...state.zones, [userId]: zones } };
}

function newCard(id: string, ownerId: string, scryfallId: string | null, faceDown = false): TableCard {
  return { id, ownerId, scryfallId, faceDown, tapped: false, face: 0 };
}

const PUBLIC = ["battlefield", "graveyard", "exile", "command"] as const;

/**
 * Cuando `userId` se va o vuelve a repartir: sus cartas desaparecen de las zonas
 * de los demás (el servidor las borró) y lo ajeno que controlaba en su campo
 * vuelve al campo de su dueño.
 */
export function releaseCards(state: GameState, userId: string): GameState {
  const own = zonesOf(state, userId);
  const foreign = own.battlefield.filter((c) => c.ownerId !== userId);
  const zones: Record<string, PlayerZones> = {};
  for (const [holder, z] of Object.entries(state.zones)) {
    if (holder === userId) {
      zones[holder] = foreign.length > 0 ? { ...z, battlefield: z.battlefield.filter((c) => c.ownerId === userId) } : z;
      continue;
    }
    const back = foreign.filter((c) => c.ownerId === holder).map((c) => ({ ...c, tapped: false }));
    const keep = (cards: TableCard[]) => cards.filter((c) => c.ownerId !== userId);
    const touched =
      back.length > 0 || PUBLIC.some((zone) => z[zone].some((c) => c.ownerId === userId));
    zones[holder] = touched
      ? {
          ...z,
          battlefield: [...keep(z.battlefield), ...back],
          graveyard: keep(z.graveyard),
          exile: keep(z.exile),
          command: keep(z.command),
        }
      : z;
  }
  return { ...state, zones };
}

/** Zonas recién repartidas a partir del resumen del servidor. */
export function dealtZones(summary: DeckSummary, previous: PlayerZones | undefined): PlayerZones {
  return {
    ...emptyZones(),
    deckName: summary.deckName,
    library: summary.library,
    sideboard: summary.sideboard,
    command: summary.command.map((c) => newCard(c.id, summary.userId, c.scryfallId)),
    version: (previous?.version ?? 0) + 1,
  };
}

/** Busca una carta pública del jugador. */
export function findCard(zones: PlayerZones, cardId: string): { zone: PublicZone; card: TableCard } | null {
  for (const zone of ["battlefield", "graveyard", "exile", "command"] as const) {
    const card = zones[zone].find((c) => c.id === cardId);
    if (card) return { zone, card };
  }
  return null;
}

/** Quién tiene en su campo la carta copiada (puede que ya no esté: entonces el log dice «ficha»). */
function copySource(state: GameState, cardId: string): { holder: string } | null {
  for (const [holder, zones] of Object.entries(state.zones)) {
    if (zones.battlefield.some((c) => c.id === cardId && !c.faceDown)) return { holder };
  }
  return null;
}

function updateCard(zones: PlayerZones, zone: PublicZone, cardId: string, patch: Partial<TableCard>): PlayerZones {
  return { ...zones, [zone]: zones[zone].map((c) => (c.id === cardId ? { ...c, ...patch } : c)) };
}

/** Hasta cuántas cartas milleadas se nombran en el log (el resto se ve en el cementerio). */
const MILL_NAMES = 6;

/** «A, B y C» con cartas del log. */
function cardList(ids: (string | null)[]): LogPart[] {
  const parts: LogPart[] = [];
  ids.forEach((id, i) => {
    if (i > 0) parts.push(i === ids.length - 1 ? " y " : ", ");
    parts.push(cardPart(id));
  });
  return parts;
}

function cardPart(scryfallId: string | null | undefined): LogPart {
  return scryfallId ? { card: scryfallId } : "una carta";
}

/** Nombre para el log de una carta a la vista (las fichas genéricas usan su nombre). */
function tablePart(card: TableCard): LogPart {
  if (card.scryfallId) return { card: card.scryfallId };
  return card.token && !card.faceDown ? `la ficha ${card.token.name}` : "una carta";
}

/** Línea del log cuando una carta sale de las zonas de otro o entra en ellas. */
function foreignMoveParts(
  actor: string,
  ownerId: string,
  fromPlayer: string,
  toPlayer: string,
  from: Zone,
  to: Zone,
  place: "top" | "bottom" | null,
  card: LogPart,
  faceDown: boolean,
): LogPart[] {
  const zoneOf = (zone: Zone, player: string, words: Record<Zone, string>): LogPart[] =>
    player === actor ? [` ${words[zone]}`] : [` ${words[zone]} de `, { player }];
  const hidden: LogPart[] = faceDown ? [" (boca abajo)"] : [];

  // Tomar de un cementerio o exilio ajeno para ponerla en mi campo.
  if (to === "battlefield" && toPlayer === actor && fromPlayer !== actor) {
    return [{ player: actor }, " puso en su campo ", card, ...zoneOf(from, fromPlayer, FROM), ...hidden];
  }
  // El dueño recupera el control de su carta.
  if (to === "battlefield" && toPlayer === actor && ownerId === actor) {
    return [{ player: actor }, " recuperó ", card, ...zoneOf(from, fromPlayer, FROM)];
  }
  const destination =
    to === "library" ? (place === "bottom" ? "al fondo de la biblioteca" : "arriba de la biblioteca") : TO[to];
  return [
    { player: actor },
    " movió ",
    card,
    ...zoneOf(from, fromPlayer, FROM),
    ` ${destination}`,
    ...(toPlayer !== actor ? [" de ", { player: toPlayer } satisfies LogPart] : []),
    ...hidden,
  ];
}

export function applyDeckLoaded(
  state: GameState,
  event: GameEvent,
  payload: EventPayload<"deck.loaded">,
  log: LogFn,
): GameState {
  const actor = event.actorId;
  if (actor === null || !(actor in state.players)) return state;
  const released = releaseCards(state, actor);
  const zones = dealtZones({ ...payload, userId: actor }, released.zones[actor]);
  const extra = payload.command.length > 0 ? ` + ${payload.command.length} en la zona de mando` : "";
  return log(withZones(released, actor, zones), event, [
    { player: actor },
    ` cargó el mazo «${payload.deckName ?? "sin nombre"}» (${plural(payload.library, "1 carta", "# cartas")}${extra})`,
  ]);
}

/** Cartas al empezar o reiniciar: cada jugador sentado queda con lo repartido. */
export function zonesForGameStart(state: GameState, decks: DeckSummary[] | undefined): Record<string, PlayerZones> {
  const zones: Record<string, PlayerZones> = {};
  for (const userId of Object.keys(state.players)) {
    const summary = decks?.find((d) => d.userId === userId);
    zones[userId] = summary ? dealtZones(summary, state.zones[userId]) : { ...emptyZones(), version: (state.zones[userId]?.version ?? 0) + 1 };
  }
  return zones;
}

/** Tope de fichas en el campo de cada jugador: cada evento copia el campo entero. */
export const MAX_TOKENS_PER_PLAYER = 300;

/** Ids de todas las cartas a la vista en la mesa (de cualquier jugador). */
function publicIds(state: GameState): Set<string> {
  const ids = new Set<string>();
  for (const zones of Object.values(state.zones)) {
    for (const card of [...zones.battlefield, ...zones.graveyard, ...zones.exile, ...zones.command]) ids.add(card.id);
  }
  return ids;
}

export function applyCardEvent(state: GameState, event: GameEvent, log: LogFn): GameState | null {
  const actor = event.actorId;
  const seated = actor !== null && actor in state.players;
  // Acciones de cartas que manda el cliente (append_event): solo con la partida en curso.
  const playing = seated && state.status === "playing";

  switch (event.type) {
    case "cards.drawn": {
      if (!seated) return state;
      const zones = zonesOf(state, actor);
      const n = Math.min(event.payload.count, zones.library);
      const next = { ...zones, library: zones.library - n, hand: zones.hand + event.payload.count, version: zones.version + 1 };
      return log(withZones(state, actor, next), event, [
        { player: actor },
        plural(event.payload.count, " robó una carta", " robó # cartas"),
      ]);
    }

    case "library.shuffled":
      if (!seated) return state;
      return log(state, event, [{ player: actor }, " barajó su biblioteca"]);

    case "library.peeked":
      if (!seated) return state;
      return log(state, event, [
        { player: actor },
        event.payload.candle
          ? " hizo Scry de vela (miró la carta de arriba de su biblioteca)"
          : event.payload.all
          ? " buscó en su biblioteca"
          : plural(event.payload.count, " miró la primera carta de su biblioteca", " miró las primeras # cartas de su biblioteca"),
      ]);

    case "cards.milled": {
      if (!seated) return state;
      const { to, faceDown, mode, cards } = event.payload;
      const zones = zonesOf(state, actor);
      const taken = new Set(zones[to].map((c) => c.id));
      const added = cards.filter((c) => !taken.has(c.id)).map((c) => newCard(c.id, actor, faceDown ? null : c.scryfallId, faceDown));
      const next = {
        ...zones,
        library: Math.max(0, zones.library - cards.length),
        [to]: [...zones[to], ...added],
        version: zones.version + 1,
      };
      const amount = plural(cards.length, "1 carta", "# cartas");
      const parts: LogPart[] = [{ player: actor }];
      if (mode) {
        const what = mode === "all" ? "toda su biblioteca" : `la mitad de su biblioteca, redondeando hacia ${mode === "half_up" ? "arriba" : "abajo"}`;
        parts.push(` volteó el calcetín: ${to === "exile" ? "exilió" : "milleó"} ${amount} (${what})`);
      } else {
        parts.push(` ${to === "exile" ? "exilió" : "milleó"} ${amount} de su biblioteca`);
      }
      if (faceDown) parts.push(" boca abajo");
      else if (cards.length <= MILL_NAMES) parts.push(": ", ...cardList(cards.map((c) => c.scryfallId)));
      return log(withZones(state, actor, next), event, parts);
    }

    case "library.revealed": {
      if (!seated) return state;
      const cards = event.payload.cards.map((c) => c.scryfallId);
      const lastReveal = { seq: event.seq, at: event.createdAt, actorId: actor, cards };
      return log({ ...state, lastReveal }, event, [
        { player: actor },
        plural(cards.length, " reveló la carta de arriba de su biblioteca: ", " reveló las primeras # cartas de su biblioteca: "),
        ...cardList(cards),
      ]);
    }

    case "library.arranged": {
      if (!seated) return state;
      const { top, bottom } = event.payload;
      if (top + bottom === 0) return state;
      const sides = [
        top > 0 ? `${plural(top, "1 carta", "# cartas")} arriba` : null,
        bottom > 0 ? `${plural(bottom, "1 carta", "# cartas")} al fondo` : null,
      ].filter((s) => s !== null);
      return log(state, event, [{ player: actor }, ` puso ${sides.join(" y ")} de su biblioteca`]);
    }

    case "mulligan.taken": {
      if (!seated) return state;
      const { returned, drawn } = event.payload;
      const zones = zonesOf(state, actor);
      const next = {
        ...zones,
        hand: Math.max(0, zones.hand - returned) + drawn,
        library: Math.max(0, zones.library + returned - drawn),
        version: zones.version + 1,
      };
      return log(withZones(state, actor, next), event, [
        { player: actor },
        ` hizo mulligan: devolvió ${returned} y robó ${drawn}`,
      ]);
    }

    case "card.moved": {
      if (!seated) return state;
      const { cardId, from, to, place, faceDown, scryfallId } = event.payload;
      // Sin estos campos (eventos viejos) todo pasa en las zonas del autor.
      const ownerId = event.payload.ownerId ?? actor;
      const fromPlayer = event.payload.fromPlayer ?? actor;
      const toPlayer = event.payload.toPlayer ?? actor;
      let next = state;
      let known: string | null = null;

      let source = zonesOf(next, fromPlayer);
      if (isPublicZone(from)) {
        const found = source[from].find((c) => c.id === cardId);
        known = found?.scryfallId ?? null;
        source = { ...source, [from]: source[from].filter((c) => c.id !== cardId) };
      } else if (from !== to || fromPlayer !== toPlayer) {
        source = { ...source, [from]: Math.max(0, source[from] - 1) };
      }
      next = withZones(next, fromPlayer, { ...source, version: source.version + 1 });

      let target = zonesOf(next, toPlayer);
      if (isPublicZone(to)) {
        target = { ...target, [to]: [...target[to], newCard(cardId, ownerId, scryfallId, faceDown)] };
      } else if (from !== to || fromPlayer !== toPlayer) {
        target = { ...target, [to]: target[to] + 1 };
      }
      if (toPlayer !== fromPlayer) target = { ...target, version: target.version + 1 };
      next = withZones(next, toPlayer, target);

      const shown = cardPart(scryfallId ?? known);
      let parts: LogPart[];
      if (fromPlayer !== actor || toPlayer !== actor) {
        parts = foreignMoveParts(actor, ownerId, fromPlayer, toPlayer, from, to, place, faceDown ? "una carta" : shown, faceDown);
      } else if (from === "hand" && to === "battlefield") {
        parts = faceDown ? [{ player: actor }, " jugó una carta boca abajo"] : [{ player: actor }, " jugó ", shown];
      } else if (from === "library" && to === "library") {
        parts = [{ player: actor }, ` puso una carta de su biblioteca ${place === "bottom" ? "al fondo" : "arriba"}`];
      } else {
        const destination =
          to === "library" ? (place === "bottom" ? "al fondo de la biblioteca" : "arriba de la biblioteca") : TO[to];
        parts = [
          { player: actor },
          " movió ",
          faceDown ? "una carta" : shown,
          ` ${FROM[from]} ${destination}${faceDown ? " (boca abajo)" : ""}`,
        ];
      }
      return log(next, event, parts);
    }

    case "card.flipped": {
      if (!seated) return state;
      const zones = zonesOf(state, actor);
      const found = findCard(zones, event.payload.cardId);
      if (!found || (found.zone !== "battlefield" && found.zone !== "exile")) return state;
      const { faceDown, scryfallId } = event.payload;
      const next = updateCard(zones, found.zone, found.card.id, { faceDown, scryfallId: faceDown ? null : scryfallId });
      return log(withZones(state, actor, next), event, [
        { player: actor },
        faceDown ? " puso boca abajo " : " volteó boca arriba ",
        cardPart(faceDown ? found.card.scryfallId : scryfallId),
      ]);
    }

    case "card.tapped": {
      if (!playing) return state;
      const zones = zonesOf(state, actor);
      const card = zones.battlefield.find((c) => c.id === event.payload.cardId);
      if (!card || card.tapped === event.payload.tapped) return state;
      const next = updateCard(zones, "battlefield", card.id, { tapped: event.payload.tapped });
      return log(withZones(state, actor, next), event, [
        { player: actor },
        event.payload.tapped ? " giró " : " enderezó ",
        tablePart(card),
      ]);
    }

    case "cards.untapped_all": {
      if (!playing) return state;
      const zones = zonesOf(state, actor);
      if (!zones.battlefield.some((c) => c.tapped)) return state;
      const next = { ...zones, battlefield: zones.battlefield.map((c) => ({ ...c, tapped: false })) };
      return log(withZones(state, actor, next), event, [{ player: actor }, " enderezó todos sus permanentes"]);
    }

    case "card.transformed": {
      if (!playing) return state;
      const zones = zonesOf(state, actor);
      const found = findCard(zones, event.payload.cardId);
      if (!found || found.card.faceDown || found.card.face === event.payload.face) return state;
      const next = updateCard(zones, found.zone, found.card.id, { face: event.payload.face });
      return log(withZones(state, actor, next), event, [{ player: actor }, " volteó ", tablePart(found.card)]);
    }

    case "token.created": {
      if (!playing) return state;
      const zones = zonesOf(state, actor);
      // Ningún id repetido en toda la mesa: si copiara el de una carta ajena,
      // anexar o quitar por id afectaría a la carta equivocada.
      const taken = publicIds(state);
      let room = MAX_TOKENS_PER_PLAYER - zones.battlefield.filter((c) => c.token).length;
      const created: TableCard[] = [];
      for (const { id, scryfallId, face, ...token } of event.payload.tokens) {
        if (room <= 0) break;
        if (taken.has(id)) continue;
        room--;
        taken.add(id);
        created.push({ ...newCard(id, actor, scryfallId), face: scryfallId ? (face ?? 0) : 0, token });
      }
      if (created.length === 0) return state;
      const next = withZones(state, actor, { ...zones, battlefield: [...zones.battlefield, ...created] });
      const first = event.payload.tokens[0];
      const stats = first.power !== null && first.toughness !== null ? ` ${first.power}/${first.toughness}` : "";
      const label: LogPart = first.scryfallId ? { card: first.scryfallId } : `${first.name}${stats}`;
      const copied = event.payload.copyOf ? copySource(state, event.payload.copyOf) : null;
      if (copied) {
        return log(next, event, [
          { player: actor },
          created.length === 1 ? " creó una copia de " : ` creó ${created.length} copias de `,
          label,
          ...(copied.holder === actor ? [] : [" de ", { player: copied.holder }]),
        ]);
      }
      return log(next, event, [
        { player: actor },
        created.length === 1 ? " creó una ficha " : ` creó ${created.length} fichas `,
        label,
      ]);
    }

    case "token.removed": {
      if (!playing) return state;
      const zones = zonesOf(state, actor);
      const found = findCard(zones, event.payload.cardId);
      const token = found?.card.token;
      if (!found || !token) return state;
      const { card, zone } = found;
      const next = { ...zones, [zone]: zones[zone].filter((c) => c.id !== card.id) };
      return log(withZones(state, actor, next), event, [
        { player: actor },
        " quitó la ficha ",
        card.scryfallId ? { card: card.scryfallId } : token.name,
      ]);
    }

    case "card.counter": {
      if (!playing) return state;
      const zones = zonesOf(state, actor);
      const card = zones.battlefield.find((c) => c.id === event.payload.cardId);
      if (!card) return state;
      const { kind, delta } = event.payload;
      const counters = { ...card.counters };
      const value = Math.max(0, Math.min(99, (counters[kind] ?? 0) + delta));
      if (value === 0) delete counters[kind];
      else counters[kind] = value;
      const next = updateCard(zones, "battlefield", card.id, {
        counters: Object.keys(counters).length > 0 ? counters : undefined,
      });
      const name = kind === "plus" ? "+1/+1" : kind === "minus" ? "−1/−1" : "lealtad";
      return log(withZones(state, actor, next), event, [
        { player: actor },
        ` ${delta > 0 ? "puso" : "quitó"} un contador ${name} en `,
        cardPart(card.scryfallId),
      ]);
    }

    default:
      return null;
  }
}
