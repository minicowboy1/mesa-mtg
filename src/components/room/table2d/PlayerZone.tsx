"use client";

import { useState, type ReactNode } from "react";
import { groupBattlefield, TableCardView, useCardInfoFor } from "@/components/cards/TableCardView";
import { CardStack } from "@/components/cards/CardStack";
import { attachmentsByHost } from "@/lib/game/attachments";
import { useTableUI } from "@/components/cards/TableUI";
import type { CardSize } from "@/components/cards/CardImage";
import { isActive, usesTeamLife } from "@/lib/game/selectors";
import { MOBILE_QUERY, useMediaQuery } from "@/lib/room/hooks";
import { emptyZones, type PlayerState, type PublicZone, type TableCard } from "@/lib/game/state";
import { Avatar } from "../Avatar";
import { LifeCounter } from "../LifeCounter";
import { CommanderDamage, CommandTax, Counters } from "../PlayersPanel";
import { useRoom } from "../RoomContext";
import { seatBorder, seatText } from "../seatColors";
import { DesignationBadges } from "../TableEffects";

/** Filas del campo en 2D. Planeswalkers, batallas y boca abajo van con encantamientos («y otros»). */
const ROWS = [
  { key: "creature", label: "Criaturas" },
  { key: "artifact", label: "Artefactos" },
  { key: "enchantment", label: "Encantamientos y otros" },
  { key: "land", label: "Tierras" },
] as const;

/**
 * Zona de un jugador en la vista 2D: vida con botones rápidos, contadores y
 * daño de comandante a la mano, pilas (biblioteca, mano, cementerio, exilio),
 * zona de mando y el campo por tipo de carta.
 */
export function PlayerZone({ player, wide = true }: { player: PlayerState; wide?: boolean }) {
  const { state, me, mine, nameOf, online } = useRoom();
  const ui = useTableUI();
  const own = player.userId === me.id;
  const playing = state.status === "playing";
  const active = playing && isActive(state, player.userId);
  const zones = state.zones[player.userId] ?? emptyZones();
  const [fieldOpen, setFieldOpen] = useState(true);
  const mobile = useMediaQuery(MOBILE_QUERY);
  const lifeOwner =
    usesTeamLife(state) && player.teamIndex !== null
      ? ({ kind: "team", teamIndex: player.teamIndex } as const)
      : ({ kind: "player", userId: player.userId } as const);

  const scryfallOf = (card: TableCard) =>
    card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null);
  // Lo anexado se dibuja bajo su anfitrión, aunque el anfitrión esté en el campo de otro.
  const attachments = attachmentsByHost(state);
  const loose = zones.battlefield.filter((card) => !card.attachedTo);
  const attachedHere = loose.flatMap((card) => (attachments.get(card.id) ?? []).map((a) => a.card));
  const visible = [...zones.battlefield, ...zones.command, ...attachedHere];
  const getCard = useCardInfoFor(visible.map(scryfallOf));
  const infoOf = (card: TableCard) => {
    const id = scryfallOf(card);
    return id ? getCard(id) : null;
  };
  const groups = groupBattlefield(loose, scryfallOf, getCard);
  const rows = ROWS.map((row) => ({
    ...row,
    cards: row.key === "enchantment" ? [...groups.enchantment, ...groups.other] : groups[row.key],
  }));
  // Cartas que ya estaban al montar la zona: no se animan (solo las que llegan después).
  const [initial] = useState(() => new Set(visible.map((card) => card.id)));
  const fieldCount = zones.battlefield.length;
  const name = own ? "Tú" : nameOf(player.userId);

  const cardList = (cards: TableCard[], zone: PublicZone, size: CardSize) => (
    <ul className="flex flex-wrap items-end gap-1.5">
      {cards.map((card) => (
        <li key={card.id} className={initial.has(card.id) ? "" : "card-in"}>
          {zone === "battlefield" && attachments.has(card.id) ? (
            <CardStack
              host={card}
              holderId={player.userId}
              attached={attachments.get(card.id)!}
              size={size}
              infoOf={infoOf}
            />
          ) : (
            <TableCardView card={card} holderId={player.userId} zone={zone} size={size} info={infoOf(card)} />
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <section
      className={`felt relative rounded-2xl border-2 p-2.5 sm:p-3 ${seatBorder(player.seatIndex)} ${active ? "turn-glow" : ""}`}
      aria-label={`Zona de ${own ? "ti" : nameOf(player.userId)}${active ? ", tiene el turno" : ""}`}
    >
      <header className="flex items-center gap-2">
        <Avatar userId={player.userId} size="md" />
        <div className="min-w-0 flex-1 leading-tight">
          <p className={`truncate font-display text-base font-semibold tracking-wide ${seatText(player.seatIndex)}`}>
            {name}
          </p>
          <DesignationBadges userId={player.userId} />
          <p className="truncate text-[11px] text-ink-muted">
            {zones.deckName ?? `Asiento ${player.seatIndex + 1}`}
            {state.hostId === player.userId ? " · anfitrión" : ""}
            {online.has(player.userId) ? "" : " · desconectado"}
          </p>
        </div>
        {active && (
          <span className="shrink-0 rounded-full bg-gold-400 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-wood-950">
            Turno
          </span>
        )}
      </header>

      {/* Ancha (ocupa toda la fila): vida a la izquierda y campo a la derecha. Si no, una columna. */}
      <div className={`mt-2 flex flex-col gap-3 ${wide ? "lg:flex-row lg:items-start" : ""}`}>
        {/* Vida, contadores y daño de comandante: siempre a la vista. */}
        <div className={`flex shrink-0 flex-col gap-1 ${wide ? "lg:w-[22rem]" : ""}`}>
          <div className="rounded-xl bg-black/30 px-1 py-2">
            <p className="label mb-1 text-center">Vida{lifeOwner.kind === "team" ? " del equipo" : ""}</p>
            <LifeCounter owner={lifeOwner} size="zone" />
          </div>
          {playing && <Counters player={player} />}
          {playing && <CommandTax player={player} />}
          {/* En el celular el desglose de los rivales empieza cerrado (el total se ve igual). */}
          {playing && <CommanderDamage player={player} collapsed={mobile && !own} />}
        </div>

        {playing && (
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <ul className="grid grid-cols-4 gap-1.5" aria-label="Pilas">
              <Pile
                label="Biblioteca"
                count={zones.library}
                onOpen={own ? ui.openLibrary : undefined}
                hint={own ? "Robar, barajar, buscar…" : undefined}
              />
              <Pile label="Mano" count={zones.hand} />
              <Pile
                label="Cementerio"
                count={zones.graveyard.length}
                onOpen={() => ui.openZone({ ownerId: player.userId, zone: "graveyard" })}
              />
              <Pile
                label="Exilio"
                count={zones.exile.length}
                onOpen={() => ui.openZone({ ownerId: player.userId, zone: "exile" })}
              />
            </ul>
            {own && zones.sideboard > 0 && (
              <button
                type="button"
                className="self-start text-xs text-ink-muted underline hover:text-ink"
                onClick={() => ui.openZone({ ownerId: player.userId, zone: "sideboard" })}
              >
                Sideboard ({zones.sideboard})
              </button>
            )}

            {zones.command.length > 0 && (
              <ZoneRow label="Mando" count={zones.command.length}>
                {cardList(zones.command, "command", own ? "sm" : "xs")}
              </ZoneRow>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="label mb-0">Campo ({fieldCount})</span>
              {fieldCount > 0 && (
                <button
                  type="button"
                  className="min-h-9 rounded-full px-3 text-xs text-ink-muted hover:bg-white/5 hover:text-ink"
                  onClick={() => setFieldOpen((v) => !v)}
                  aria-expanded={fieldOpen}
                >
                  {fieldOpen ? "Contraer" : "Mostrar"}
                </button>
              )}
            </div>
            {fieldCount === 0 && (
              <p className="rounded-lg border border-dashed border-white/10 px-3 py-4 text-center text-xs text-ink-muted">
                {own ? "Juega cartas desde tu mano (abajo)." : "Sin cartas en el campo."}
              </p>
            )}
            {fieldOpen && fieldCount > 0 && (
              // Filas cortas comparten renglón (p. ej. 1 artefacto junto a 2 encantamientos).
              <div className="flex flex-wrap gap-1.5">
                {rows.map(
                  (row) =>
                    row.cards.length > 0 && (
                      <ZoneRow key={row.key} label={row.label} count={row.cards.length}>
                        {cardList(row.cards, "battlefield", row.key === "land" ? (own ? "sm" : "xs") : own ? "md" : "sm")}
                      </ZoneRow>
                    ),
                )}
              </div>
            )}
            {own && fieldCount > 0 && fieldOpen && (
              <p className="text-[11px] text-ink-muted">Toca una carta para girarla. Mantén pulsado para moverla.</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ZoneRow({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <div className="min-w-0 max-w-full grow rounded-xl border border-white/8 bg-black/25 p-1.5">
      <p className="mb-1 px-0.5 text-[11px] font-semibold uppercase tracking-wider text-gold-300">
        {label} <span className="font-normal text-ink-muted">· {count}</span>
      </p>
      {children}
    </div>
  );
}

/** Pila con conteo; si se puede abrir, es un botón de 44 px o más. */
function Pile({ label, count, onOpen, hint }: { label: string; count: number; onOpen?: () => void; hint?: string }) {
  const content = (
    <>
      <span className="font-serif text-xl font-bold tabular-nums leading-none text-gold-300">{count}</span>
      <span className="mt-0.5 max-w-full truncate text-[10px] uppercase text-ink/80 sm:tracking-wide">{label}</span>
    </>
  );
  const base = "flex min-h-12 w-full flex-col items-center justify-center rounded-xl px-1 py-1.5";
  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={`${base} border border-gold-400/25 bg-black/35 transition-colors hover:bg-black/55 active:bg-gold-400/10`}
          title={hint ?? `Ver ${label.toLowerCase()}`}
        >
          {content}
        </button>
      ) : (
        <div className={`${base} border border-white/5 bg-black/20`}>{content}</div>
      )}
    </li>
  );
}
