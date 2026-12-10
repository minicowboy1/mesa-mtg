"use client";

import type { CardInfo } from "@/lib/cards/types";
import type { Attached } from "@/lib/game/attachments";
import type { TableCard } from "@/lib/game/state";
import { CARD_WIDTH, type CardSize } from "./CardImage";
import { TableCardView } from "./TableCardView";

/** Cuánto asoma cada carta anexada por arriba del anfitrión (en anchos de carta). */
const PEEK = 0.26;

/**
 * Carta del campo con lo que tiene anexado (equipos, auras…) asomando por
 * detrás, como en la mesa real. Cada carta sigue siendo su propio botón.
 */
export function CardStack({
  host,
  holderId,
  attached,
  size,
  infoOf,
}: {
  host: TableCard;
  /** En el campo de quién está el anfitrión. */
  holderId: string;
  /** Lo anexado puede estar en el campo de otro jugador (quien lo controla). */
  attached: Attached[];
  size: CardSize;
  infoOf: (card: TableCard) => CardInfo | null | undefined;
}) {
  return (
    <div
      className={`relative ${CARD_WIDTH[size]}`}
      style={{ paddingTop: `calc(var(--w) * ${PEEK * attached.length})` }}
      aria-label={`Carta con ${attached.length === 1 ? "1 carta anexada" : `${attached.length} cartas anexadas`}`}
    >
      {attached.map(({ playerId, card }, i) => (
        <div key={card.id} className="absolute left-0" style={{ top: `calc(var(--w) * ${PEEK * i})`, zIndex: i }}>
          <TableCardView card={card} holderId={playerId} zone="battlefield" size={size} info={infoOf(card)} />
        </div>
      ))}
      <div className="relative" style={{ zIndex: attached.length }}>
        <TableCardView card={host} holderId={holderId} zone="battlefield" size={size} info={infoOf(host)} />
      </div>
    </div>
  );
}
