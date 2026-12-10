"use client";

import { useState } from "react";
import { useCardOps } from "@/components/cards/TableUI";
import { seatsFrom } from "@/lib/game/reducer";
import { canControlTurn, isActive } from "@/lib/game/selectors";
import { PHASE_LABELS } from "@/lib/game/events";
import { MOBILE_QUERY } from "@/lib/room/hooks";
import { CenterPanel } from "../CenterPanel";
import { RevealResult } from "../RevealResult";
import { DiceResult } from "../Dice";
import { PlayersDock } from "../PlayersPanel";
import { useRoom } from "../RoomContext";
import { TableBar } from "../TableBar";
import { PlayerZone } from "./PlayerZone";

/**
 * Mesa en 2D: el mismo estado que la 3D, pintado como zonas por jugador.
 * Rivales arriba, tu zona abajo (junto a tu mano), como sentado a la mesa.
 */
export function Table2D() {
  const { state, me, spectator } = useRoom();
  const [playersOpen, setPlayersOpen] = useState(false);
  const [phasesOpen, setPhasesOpen] = useState(() => !window.matchMedia(MOBILE_QUERY).matches);
  const players = seatsFrom(state, me.id);
  const seated = me.id in state.players;
  const others = seated ? players.slice(1) : players;
  const mine = seated ? players[0] : null;
  const playing = state.status === "playing";

  return (
    <div className="absolute inset-0 flex flex-col" data-table>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-3 sm:px-4">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3">
          {!playing ? (
            <CenterPanel />
          ) : phasesOpen ? (
            <div className="flex flex-col gap-1">
              <CenterPanel />
              <button
                type="button"
                className="min-h-9 self-end rounded-full px-3 text-xs text-ink-muted hover:text-ink"
                onClick={() => setPhasesOpen(false)}
              >
                Ocultar fases ▴
              </button>
            </div>
          ) : (
            <TurnStrip onExpand={() => setPhasesOpen(true)} />
          )}

          {playing && players.length === 0 && (
            <p className="py-10 text-center text-sm text-ink-muted">
              {spectator ? "Todavía no hay nadie sentado." : "Siéntate para ver tu zona."}
            </p>
          )}
          {playing && others.length > 0 && (
            <div className={`grid gap-3 ${others.length > 1 ? "xl:grid-cols-2" : ""}`}>
              {others.map((player) => (
                <PlayerZone key={player.userId} player={player} wide={others.length === 1} />
              ))}
            </div>
          )}
          {playing && mine && <PlayerZone player={mine} />}
        </div>
      </div>

      <TableBar
        className="border-t border-white/10 bg-black/40 px-2 py-1.5 sm:px-4"
        playersOpen={playersOpen}
        onTogglePlayers={() => setPlayersOpen((v) => !v)}
        panelOpen={playing && phasesOpen}
        onTogglePanel={() => setPhasesOpen((v) => !v)}
      />

      <DiceResult />
      <RevealResult />
      {playersOpen && <PlayersDock onClose={() => setPlayersOpen(false)} />}
    </div>
  );
}

/** Turno en una línea: de quién es, fase y «Pasar turno» a mano. Se expande al panel completo. */
function TurnStrip({ onExpand }: { onExpand: () => void }) {
  const { state, me, sync, notify, ownerLabel } = useRoom();
  const ops = useCardOps();
  const active = state.turn.active;
  const mine = isActive(state, me.id);
  const anyTapped = state.zones[me.id]?.battlefield.some((c) => c.tapped) ?? false;

  async function pass() {
    const error = await sync.send("turn.passed", { turn: state.turn.number });
    if (error) notify(error);
  }

  let headline = "Nadie tiene el turno";
  if (active?.kind === "team") headline = mine ? "Turno de tu equipo" : `Turno del ${ownerLabel(active)}`;
  else if (active) headline = mine ? "Te toca a ti" : `Le toca a ${ownerLabel(active)}`;

  return (
    <section
      className={`panel flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 ${mine ? "border-gold-400/50" : ""}`}
      aria-label="Turno"
    >
      <button type="button" className="flex min-h-11 min-w-0 flex-1 items-baseline gap-2 text-left" onClick={onExpand}>
        <span className="label mb-0 shrink-0">Turno {state.turn.number}</span>
        <span className={`truncate font-serif text-lg font-semibold ${mine ? "text-gold-300" : ""}`}>{headline}</span>
        {state.turn.phase && (
          <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-ink/90">
            {PHASE_LABELS[state.turn.phase]}
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs text-ink-muted" aria-hidden>
          ▾
        </span>
        <span className="sr-only">Ver fases y opciones del turno</span>
      </button>
      <div className="flex gap-1.5">
        {anyTapped && (
          <button type="button" className="btn btn-ghost min-h-11 px-3" onClick={() => void ops.untapAll()}>
            Enderezar todo
          </button>
        )}
        {canControlTurn(state, me.id) && (
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={pass}>
            Pasar turno
          </button>
        )}
      </div>
    </section>
  );
}
