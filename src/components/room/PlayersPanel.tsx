"use client";

import { useState } from "react";
import { BottomSheet } from "@/components/BottomSheet";
import { useCardInfoFor } from "@/components/cards/TableCardView";
import { displayName } from "@/lib/cards/types";
import { seatsFrom } from "@/lib/game/reducer";
import { MOBILE_QUERY, useMediaQuery } from "@/lib/room/hooks";
import {
  canEditCounters,
  canTrackCommanderDamage,
  commanderDamageMax,
  commanderIds,
  commanderDamageTotal,
  isActive,
  usesTeamLife,
} from "@/lib/game/selectors";
import type { PlayerState } from "@/lib/game/state";
import { Avatar } from "./Avatar";
import { LifeCounter } from "./LifeCounter";
import { useRoom } from "./RoomContext";
import { seatBorder, seatText } from "./seatColors";
import { DesignationBadges, TableEffects } from "./TableEffects";

/** A partir de aquí se resalta (la app no declara perdedores; solo avisa). */
export const COMMANDER_LETHAL = 21;

/** Vida, daño de comandante y contadores de todos. `bare`: sin marco ni título (dentro de una hoja). */
export function PlayersPanel({ onClose, bare = false }: { onClose: () => void; bare?: boolean }) {
  const { state, me } = useRoom();
  const players = seatsFrom(state, me.id);

  const list = (
    <>
      {players.length === 0 && <p className="px-1 text-sm text-ink-muted">Todavía no hay nadie sentado.</p>}
      <TableEffects />
      {players.map((player) => (
        <PlayerCard key={player.userId} player={player} />
      ))}
      <Watchers />
      <Banned />
    </>
  );
  if (bare) return <div className="flex flex-col gap-2">{list}</div>;

  return (
    <section className="panel flex flex-col gap-2 p-2" aria-label="Jugadores">
      <div className="flex items-center justify-between px-1">
        <h2 className="font-serif text-base font-semibold">Jugadores</h2>
        <button type="button" className="btn btn-ghost px-2 py-0.5 text-xs" onClick={onClose}>
          Cerrar
        </button>
      </div>
      {list}
    </section>
  );
}

/** Panel de jugadores: hoja inferior en el celular, panel flotante a la derecha en pantallas anchas. */
export function PlayersDock({ onClose }: { onClose: () => void }) {
  const mobile = useMediaQuery(MOBILE_QUERY);
  if (mobile) {
    return (
      <BottomSheet title="Jugadores" onClose={onClose}>
        <PlayersPanel onClose={onClose} bare />
      </BottomSheet>
    );
  }
  return (
    <div className="absolute right-2 top-2 z-20 max-h-[calc(100%-3.5rem)] w-[min(19rem,calc(100%-1rem))] overflow-auto">
      <PlayersPanel onClose={onClose} />
    </div>
  );
}

function PlayerCard({ player }: { player: PlayerState }) {
  const { state, me, nameOf, online } = useRoom();
  const own = player.userId === me.id;
  const playing = state.status === "playing";
  const active = playing && isActive(state, player.userId);
  const lifeOwner =
    usesTeamLife(state) && player.teamIndex !== null
      ? ({ kind: "team", teamIndex: player.teamIndex } as const)
      : ({ kind: "player", userId: player.userId } as const);

  return (
    <article className={`rounded-xl border bg-black/25 p-2 ${seatBorder(player.seatIndex)} ${active ? "turn-glow" : ""}`}>
      <header className="flex items-center gap-2">
        <Avatar userId={player.userId} size="md" />
        <span className="min-w-0 flex-1 leading-tight">
          <span className={`block truncate font-semibold ${seatText(player.seatIndex)}`}>
            {nameOf(player.userId)}
            {own && <span className="font-normal text-ink-muted"> · tú</span>}
          </span>
          <DesignationBadges userId={player.userId} />
          <span className="block text-[11px] text-ink-muted">
            Asiento {player.seatIndex + 1}
            {state.hostId === player.userId ? " · anfitrión" : ""}
            {online.has(player.userId) ? "" : " · desconectado"}
          </span>
        </span>
        {active && <span className="rounded-full bg-gold-400/15 px-2 py-0.5 text-[10px] font-semibold text-gold-300">turno</span>}
        <KickButton userId={player.userId} />
      </header>
      <div className="mt-1">
        <LifeCounter owner={lifeOwner} size="md" />
      </div>
      {playing && <Counters player={player} />}
      {playing && <CommandTax player={player} />}
      {playing && <CommanderDamage player={player} />}
    </article>
  );
}

/** «Expulsar» para el anfitrión, en cualquiera que no sea él. */
export function KickButton({ userId, className = "" }: { userId: string; className?: string }) {
  const { state, me, actions, nameOf, spectator } = useRoom();
  const [busy, setBusy] = useState(false);
  if (spectator || state.hostId !== me.id || userId === me.id) return null;

  async function kick() {
    setBusy(true);
    await actions.kick(userId);
    setBusy(false);
  }

  return (
    <button
      type="button"
      className={`btn btn-ghost h-10 shrink-0 px-2.5 py-0 text-xs text-rose-200 md:h-7 md:text-[11px] ${className}`}
      disabled={busy}
      onClick={kick}
      aria-label={`Expulsar a ${nameOf(userId)}`}
      title="Sacarlo de la sala"
    >
      Expulsar
    </button>
  );
}

/** Conectados que miran sin asiento. */
function Watchers() {
  const { spectators, nameOf } = useRoom();
  if (spectators.length === 0) return null;
  return (
    <section className="rounded-xl border border-white/10 bg-black/25 p-2">
      <h3 className="label mb-1">Mirando</h3>
      <ul className="flex flex-col gap-1">
        {spectators.map((id) => (
          <li key={id} className="flex items-center gap-2 text-sm">
            <Avatar userId={id} size="sm" />
            <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
            <KickButton userId={id} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Solo el anfitrión: expulsados, con «Dejar volver». */
function Banned() {
  const { state, me, actions, nameOf, spectator } = useRoom();
  const [busy, setBusy] = useState<string | null>(null);
  if (spectator || state.hostId !== me.id || state.banned.length === 0) return null;

  async function readmit(userId: string) {
    setBusy(userId);
    await actions.readmit(userId);
    setBusy(null);
  }

  return (
    <section className="rounded-xl border border-white/10 bg-black/25 p-2">
      <h3 className="label mb-1">Expulsados</h3>
      <ul className="flex flex-col gap-1">
        {state.banned.map((id) => (
          <li key={id} className="flex items-center gap-2 text-sm text-ink-muted">
            <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
            <button
              type="button"
              className="btn btn-ghost h-10 shrink-0 px-2.5 py-0 text-xs md:h-7 md:text-[11px]"
              disabled={busy !== null}
              onClick={() => readmit(id)}
            >
              Dejar volver
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Daño de comandante que recibió `player`, por atacante, con botones rápidos. */
export function CommanderDamage({ player, collapsed = false }: { player: PlayerState; collapsed?: boolean }) {
  const { state, me, nameOf, sync, notify, spectator } = useRoom();
  const commander = state.format === "commander";
  const total = commanderDamageTotal(player);
  const attackers = seatsFrom(state, me.id).filter((p) => p.userId !== player.userId);
  // Atacantes que ya no están sentados pero dejaron daño anotado.
  const gone = Object.keys(player.commanderDamage ?? {}).filter((id) => !(id in state.players));
  if (!commander && total === 0 && spectator) return null;

  async function send(from: string, amount: number) {
    const error = await sync.send("commander.damage", { from, to: player.userId, amount });
    if (error) notify(error);
  }

  const lethal = commanderDamageMax(player) >= COMMANDER_LETHAL;

  return (
    <details className="mt-2 border-t border-white/10 pt-1.5" open={!collapsed && (commander || total > 0)}>
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs">
        <span className="label mb-0">Daño de comandante</span>
        <span className={`font-serif text-base font-bold tabular-nums ${lethal ? "text-rose-300" : "text-gold-300"}`}>
          {total}
        </span>
      </summary>
      <ul className="mt-1 flex flex-col gap-1">
        {attackers.map((attacker) => {
          const value = player.commanderDamage?.[attacker.userId] ?? 0;
          const editable = !spectator && canTrackCommanderDamage(state, me.id, attacker.userId, player.userId);
          const label = attacker.userId === me.id ? "ti" : nameOf(attacker.userId);
          return (
            <li key={attacker.userId} className="flex items-center gap-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate">
                de <span className={`font-semibold ${seatText(attacker.seatIndex)}`}>{label}</span>
              </span>
              <span
                className={`w-7 text-right font-bold tabular-nums ${value >= COMMANDER_LETHAL ? "text-rose-300" : ""}`}
                title={value >= COMMANDER_LETHAL ? "21 o más de un mismo comandante" : undefined}
              >
                {value}
              </span>
              {editable && (
                <span className="flex gap-0.5">
                  <button
                    type="button"
                    className="btn btn-ghost h-10 min-w-10 px-1.5 py-0 text-xs md:h-6 md:min-w-0 md:text-[11px]"
                    disabled={value === 0}
                    onClick={() => send(attacker.userId, -1)}
                    aria-label={`Quitar 1 de daño de comandante de ${label}`}
                  >
                    −1
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost h-10 min-w-10 px-1.5 py-0 text-xs md:h-6 md:min-w-0 md:text-[11px]"
                    onClick={() => send(attacker.userId, 1)}
                    aria-label={`Sumar 1 de daño de comandante de ${label}`}
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost h-10 min-w-10 px-1.5 py-0 text-xs md:h-6 md:min-w-0 md:text-[11px]"
                    onClick={() => send(attacker.userId, 5)}
                    aria-label={`Sumar 5 de daño de comandante de ${label}`}
                  >
                    +5
                  </button>
                </span>
              )}
            </li>
          );
        })}
        {gone.map((id) => (
          <li key={id} className="flex items-center gap-1.5 text-xs text-ink-muted">
            <span className="min-w-0 flex-1 truncate">de {nameOf(id)} (se levantó)</span>
            <span className="w-7 text-right font-bold tabular-nums">{player.commanderDamage?.[id]}</span>
          </li>
        ))}
        {attackers.length === 0 && <li className="text-xs text-ink-muted">Nadie más en la mesa.</li>}
      </ul>
      {lethal && <p className="mt-1 text-[11px] text-rose-200">21 o más de un comandante. La mesa decide.</p>}
    </details>
  );
}

/** Impuesto de comandante de cada carta de mando del jugador. La app no lo cobra: solo lo anota. */
export function CommandTax({ player }: { player: PlayerState }) {
  const { state, me, sync, notify, spectator } = useRoom();
  const getCard = useCardInfoFor((player.commanders ?? []).map((c) => c.scryfallId));
  const editable = !spectator && canEditCounters(state, me.id, player.userId);
  const taxed = Object.keys(player.commandTax ?? {}).length > 0;
  if (!taxed && !(player.commanders?.length || (state.format === "commander" && editable))) return null;

  async function send(cardId: string, delta: number) {
    const error = await sync.send("commander.tax", { ownerId: player.userId, cardId, delta });
    if (error) notify(error);
  }

  return (
    <div className="mt-2 border-t border-white/10 pt-1.5">
      <span className="label mb-0">Impuesto de comandante</span>
      <ul className="mt-1 flex flex-col gap-1">
        {commanderIds(player).map((cardId) => {
          const scryfallId = player.commanders?.find((c) => c.id === cardId)?.scryfallId ?? null;
          const info = scryfallId ? getCard(scryfallId) : null;
          const name = info ? displayName(info) : "Comandante";
          const value = player.commandTax?.[cardId] ?? 0;
          return (
            <li key={cardId} className="flex items-center gap-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="w-7 text-right font-bold tabular-nums text-gold-300" title="Maná extra al lanzarlo desde la zona de mando">
                +{value}
              </span>
              {editable && (
                <span className="flex gap-0.5">
                  <button
                    type="button"
                    className="btn btn-ghost h-10 min-w-10 px-1.5 py-0 text-xs md:h-6 md:min-w-0 md:text-[11px]"
                    disabled={value === 0}
                    onClick={() => send(cardId, -2)}
                    aria-label={`Quitar 2 de impuesto a ${name}`}
                  >
                    −2
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost h-10 min-w-10 px-1.5 py-0 text-xs md:h-6 md:min-w-0 md:text-[11px]"
                    onClick={() => send(cardId, 2)}
                    aria-label={`Sumar 2 de impuesto a ${name}`}
                  >
                    +2
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SUGGESTED_COUNTERS = ["Veneno", "Energía", "Experiencia", "Rad", "Tickets", "+1/+1"];

/** Contadores con nombre libre del jugador. La app no sabe qué significan: solo los cuenta. */
export function Counters({ player }: { player: PlayerState }) {
  const { state, me, sync, notify, spectator } = useRoom();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const editable = !spectator && canEditCounters(state, me.id, player.userId);
  const counters = Object.entries(player.counters ?? {});
  if (!editable && counters.length === 0) return null;

  async function change(counter: string, delta: number) {
    const error =
      delta > 0
        ? await sync.send("counter.added", { ownerId: player.userId, name: counter, amount: delta })
        : await sync.send("counter.removed", { ownerId: player.userId, name: counter, amount: -delta });
    if (error) notify(error);
  }

  async function create(counter: string) {
    const trimmed = counter.trim().slice(0, 24);
    if (!trimmed) return;
    setAdding(false);
    setName("");
    await change(trimmed, 1);
  }

  return (
    <div className="mt-2 border-t border-white/10 pt-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="label mb-0">Contadores</span>
        {editable && !adding && (
          <button type="button" className="btn btn-ghost h-10 px-3 py-0 text-xs md:h-6 md:px-2 md:text-[11px]" onClick={() => setAdding(true)}>
            + Contador
          </button>
        )}
      </div>
      {counters.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-1">
          {counters.map(([counter, value]) => (
            <li key={counter} className="flex items-center gap-0.5 rounded-full bg-white/5 py-0.5 pl-2 pr-0.5 text-xs">
              <span className="max-w-24 truncate">{counter}</span>
              <span className="mx-1 text-base font-bold tabular-nums text-gold-300 md:text-sm">{value}</span>
              {editable && (
                <>
                  <button
                    type="button"
                    className="size-10 rounded-full text-base hover:bg-white/10 md:size-6 md:text-sm"
                    onClick={() => change(counter, -1)}
                    aria-label={`Quitar 1 a ${counter}`}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="size-10 rounded-full text-base hover:bg-white/10 md:size-6 md:text-sm"
                    onClick={() => change(counter, 1)}
                    aria-label={`Sumar 1 a ${counter}`}
                  >
                    +
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form
          className="mt-1.5 flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void create(name);
          }}
        >
          <div className="flex gap-1">
            <input
              autoFocus
              className="field py-1 text-sm"
              placeholder="Nombre (veneno, energía…)"
              maxLength={24}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="Nombre del contador"
            />
            <button className="btn btn-primary px-3 py-1 text-xs" disabled={name.trim() === ""}>
              Añadir
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {SUGGESTED_COUNTERS.filter((s) => !counters.some(([c]) => c.toLowerCase() === s.toLowerCase())).map((s) => (
              <button key={s} type="button" className="btn btn-ghost h-9 px-3 py-0 text-xs md:h-6 md:px-2 md:text-[11px]" onClick={() => create(s)}>
                {s}
              </button>
            ))}
            <button type="button" className="ml-auto min-h-9 px-1 text-xs text-ink-muted underline md:min-h-0 md:text-[11px]" onClick={() => setAdding(false)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
