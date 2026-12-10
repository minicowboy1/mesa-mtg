"use client";

import { useRoom } from "@/components/room/RoomContext";
import { displayName, type CardInfo } from "@/lib/cards/types";
import { attachmentsByHost, canAttach, findOnBattlefield } from "@/lib/game/attachments";
import { playersBySeat } from "@/lib/game/selectors";
import type { TableCard } from "@/lib/game/state";
import { CARD_WIDTH, CardImage } from "./CardImage";
import { TokenFace, useCardInfoFor } from "./TableCardView";

// Anexar (equipar, encantar…) una carta a otra del campo. La app no revisa si
// la carta «puede» anexarse a esa: lo deciden los jugadores.

/** scryfall_id que este cliente puede ver de una carta del campo. */
function useVisibleId() {
  const { me, mine } = useRoom();
  return (card: TableCard) =>
    card.faceDown && card.ownerId !== me.id
      ? null
      : (card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null));
}

function cardName(card: TableCard, info: CardInfo | null | undefined): string {
  if (card.token && !card.scryfallId) return card.token.name;
  if (info) return displayName(info, card.face);
  return card.faceDown ? "Carta boca abajo" : "Carta";
}

/** «Anexada a…» y «Tiene anexadas…» en la carta abierta. */
export function AttachInfo({ card }: { card: TableCard }) {
  const { state, me, nameOf } = useRoom();
  const visibleId = useVisibleId();
  const host = card.attachedTo ? findOnBattlefield(state, card.attachedTo) : null;
  const attached = attachmentsByHost(state).get(card.id) ?? [];
  const getCard = useCardInfoFor([host?.card ?? null, ...attached.map((a) => a.card)].map((c) => (c ? visibleId(c) : null)));
  const nameFor = (c: TableCard) => {
    const id = visibleId(c);
    return cardName(c, id ? getCard(id) : null);
  };
  const whose = (playerId: string) => (playerId === me.id ? "" : ` (de ${nameOf(playerId)})`);
  if (!host && attached.length === 0) return null;
  return (
    <div className="rounded-lg bg-black/25 px-3 py-2 text-xs text-ink-muted">
      {host && (
        <p>
          Anexada a <span className="text-ink">{nameFor(host.card)}</span>
          {whose(host.playerId)}
        </p>
      )}
      {attached.length > 0 && (
        <p>
          Tiene anexada{attached.length > 1 ? "s" : ""}:{" "}
          {attached.map((a, i) => (
            <span key={a.card.id}>
              {i > 0 && ", "}
              <span className="text-ink">{nameFor(a.card)}</span>
              {whose(a.playerId)}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** Lista las cartas del campo de todos a las que se puede anexar `card`. */
export function AttachPicker({
  card,
  onPick,
  onCancel,
}: {
  card: TableCard;
  onPick: (hostId: string) => void;
  onCancel: () => void;
}) {
  const { state, me, nameOf } = useRoom();
  const visibleId = useVisibleId();
  // Yo primero, luego el resto en orden de asiento.
  const players = playersBySeat(state).sort((a, b) => Number(b.userId === me.id) - Number(a.userId === me.id));
  const groups = players
    .map((p) => ({
      userId: p.userId,
      cards: (state.zones[p.userId]?.battlefield ?? []).filter((c) => canAttach(state, me.id, card.id, c.id)),
    }))
    .filter((g) => g.cards.length > 0);
  const getCard = useCardInfoFor(groups.flatMap((g) => g.cards.map(visibleId)));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">¿A qué carta la anexas?</p>
        <button type="button" className="btn btn-ghost px-3 py-1 text-xs" onClick={onCancel}>
          Volver
        </button>
      </div>
      {groups.length === 0 && (
        <p className="text-sm text-ink-muted">
          No hay otra carta en el campo para anexarla. (Una carta que ya tiene algo anexado no se puede anexar.)
        </p>
      )}
      <div className="flex max-h-[45vh] flex-col gap-3 overflow-y-auto pr-1">
        {groups.map((g) => (
          <section key={g.userId}>
            <p className="label mb-1">{g.userId === me.id ? "Tu campo" : `Campo de ${nameOf(g.userId)}`}</p>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {g.cards.map((c) => {
                const id = visibleId(c);
                const info = id ? getCard(id) : null;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onPick(c.id)}
                      className={`flex w-full flex-col items-center gap-1 rounded-lg p-1 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-gold-400 ${CARD_WIDTH.sm}`}
                    >
                      {c.token && !c.scryfallId ? (
                        <TokenFace token={c.token} />
                      ) : (
                        <CardImage card={id ? info : null} face={c.face} size="sm" hidden={!id} />
                      )}
                      <span className="line-clamp-2 text-center text-[11px] leading-tight">{cardName(c, info)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
