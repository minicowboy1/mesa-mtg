"use client";

import { useRef, type PointerEvent } from "react";
import { useCardInfo } from "@/lib/cards/store";
import { cardGroup, displayName, type BattlefieldGroup, type CardInfo } from "@/lib/cards/types";
import type { PublicZone, TableCard } from "@/lib/game/state";
import { useRoom } from "@/components/room/RoomContext";
import { CARD_RATIO, CARD_WIDTH, CardImage, type CardSize } from "./CardImage";
import { useCardOps, useTableUI } from "./TableUI";

const HOLD_MS = 450;

/**
 * Toque corto y toque largo en el mismo elemento. En desktop el clic derecho
 * hace de toque largo; en Android el navegador ya manda "contextmenu".
 */
export function usePress(onTap: () => void, onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  return {
    onPointerDown: (e: PointerEvent) => {
      held.current = false;
      if (e.pointerType === "mouse") return;
      start.current = { x: e.clientX, y: e.clientY };
      cancel();
      timer.current = setTimeout(() => {
        held.current = true;
        onHold();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      cancel();
      if (!held.current) {
        held.current = true;
        onHold();
      }
    },
    onClick: () => {
      if (held.current) {
        held.current = false;
        return;
      }
      onTap();
    },
  };
}

/**
 * Carta en una zona pública. En mi campo: toque = girar/enderezar, toque largo
 * (o clic derecho) = acciones. En el resto: toque = abrir la carta.
 */
export function TableCardView({
  card,
  holderId,
  zone,
  size,
  info,
}: {
  card: TableCard;
  /** De quién son las zonas donde está (quien la controla en el campo). */
  holderId: string;
  zone: PublicZone;
  size: CardSize;
  info: CardInfo | null | undefined;
}) {
  const { me, mine, nameOf } = useRoom();
  const ui = useTableUI();
  const ops = useCardOps();
  const own = holderId === me.id;
  const foreign = card.ownerId !== holderId;
  const scryfallId = card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null);
  const open = () => ui.select({ source: "table", ownerId: holderId, zone, card });
  const press = usePress(own && zone === "battlefield" ? () => void ops.tap(card) : open, open);

  return (
    <button
      type="button"
      {...press}
      onMouseEnter={() => scryfallId && ui.setPreview({ scryfallId, face: card.face })}
      onMouseLeave={() => ui.setPreview(null)}
      className={`relative shrink-0 select-none rounded-[4.5%] transition-[width] duration-150 focus-visible:outline-2 focus-visible:outline-gold-400 ${CARD_WIDTH[size]}`}
      style={{
        width: card.tapped ? `calc(var(--w) * ${CARD_RATIO})` : "var(--w)",
        height: `calc(var(--w) * ${CARD_RATIO})`,
      }}
      aria-label={`${info ? displayName(info, card.face) : (card.token?.name ?? "Carta")}. ${card.tapped ? "Girada. " : ""}${card.faceDown ? "Boca abajo. " : ""}${own && zone === "battlefield" ? "Toca para girar, mantén para más opciones" : "Ver carta"}`}
      title={own && zone === "battlefield" ? "Clic: girar · clic derecho: más" : undefined}
    >
      {/* Ancho explícito: sin él, el span absoluto se encoge y el max-width de <img> achica la carta. */}
      <span
        className="absolute left-1/2 top-1/2 block w-[var(--w)] transition-transform duration-150"
        style={{ transform: `translate(-50%, -50%) rotate(${card.tapped ? 90 : 0}deg)` }}
      >
        {card.token && !card.scryfallId ? (
          <TokenFace token={card.token} />
        ) : (
          <CardImage
            card={scryfallId ? info : null}
            face={card.face}
            size={size}
            hidden={!scryfallId}
            className={card.faceDown && scryfallId ? "opacity-60 ring-2 ring-amber-300/60" : card.token ? "ring-1 ring-sky-300/50" : ""}
          />
        )}
      </span>
      {foreign && (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-b-[4.5%] bg-black/70 px-1 text-center text-[10px] leading-4 text-gold-300">
          de {card.ownerId === me.id ? "ti" : nameOf(card.ownerId)}
        </span>
      )}
    </button>
  );
}

/** Agrupa el campo por tipo (criaturas, artefactos, encantamientos, otros, tierras). */
export function groupBattlefield(
  cards: TableCard[],
  scryfallOf: (card: TableCard) => string | null,
  getCard: (id: string) => CardInfo | null | undefined,
): Record<BattlefieldGroup, TableCard[]> {
  const groups: Record<BattlefieldGroup, TableCard[]> = { creature: [], artifact: [], enchantment: [], other: [], land: [] };
  for (const card of cards) {
    const id = card.faceDown ? null : scryfallOf(card);
    const info = id ? getCard(id) : null;
    const group: BattlefieldGroup = info ? cardGroup(info, card.face) : card.token && !card.faceDown ? card.token.kind : "other";
    groups[group].push(card);
  }
  return groups;
}

const COLOR_FILL: Record<string, string> = {
  W: "#e9e2c8",
  U: "#3b6fb0",
  B: "#3a3238",
  R: "#b0402f",
  G: "#2f7a45",
};

/** Ficha genérica dibujada (sin imagen de Scryfall). */
export function TokenFace({ token }: { token: NonNullable<TableCard["token"]> }) {
  const colors = token.colors.map((c) => COLOR_FILL[c]);
  const background =
    colors.length === 0
      ? "linear-gradient(160deg,#6b6f75,#3d4045)"
      : colors.length === 1
        ? `linear-gradient(160deg,${colors[0]},#1b1b1b)`
        : `linear-gradient(160deg,${colors.join(",")})`;
  const stats = token.power !== null && token.toughness !== null ? `${token.power}/${token.toughness}` : null;
  return (
    <div
      className="relative flex aspect-[488/680] w-[var(--w)] flex-col justify-between overflow-hidden rounded-[4.5%] border border-black/60 p-[6%] text-left text-white shadow-card"
      style={{ background }}
    >
      <span className="line-clamp-2 rounded bg-black/45 px-[4%] font-serif text-[calc(var(--w)*0.13)] font-bold leading-tight">
        {token.name}
      </span>
      <span className="text-[calc(var(--w)*0.1)] uppercase tracking-wide text-white/80 drop-shadow">Ficha</span>
      {stats && (
        <span className="self-end rounded bg-black/55 px-[5%] font-serif text-[calc(var(--w)*0.16)] font-bold tabular-nums">
          {stats}
        </span>
      )}
    </div>
  );
}

export function useCardInfoFor(ids: (string | null)[]) {
  const { supabase } = useRoom();
  return useCardInfo(
    supabase,
    ids.filter((id): id is string => id !== null),
  );
}
