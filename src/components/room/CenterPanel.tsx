"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { FormatFields, isValidLife, type FormatConfig } from "@/components/FormatFields";
import { PHASES, PHASE_LABELS, type Phase } from "@/lib/game/events";
import { FORMATS, MAX_SEATS, playerCountWarning, teamName } from "@/lib/game/formats";
import { DayNightBadge } from "./TableEffects";
import { canControlTurn, isActive, isHost, playersBySeat } from "@/lib/game/selectors";
import type { GameState } from "@/lib/game/state";
import { useCardOps } from "@/components/cards/TableUI";
import { Avatar } from "./Avatar";
import { DeckPanel } from "./DeckPanel";
import { useRoom } from "./RoomContext";
import { seatText } from "./seatColors";
import { InviteCard } from "./InviteCard";
import { KickButton } from "./PlayersPanel";

export function CenterPanel() {
  const { state } = useRoom();
  if (state.status === "playing") {
    return (
      <div className="flex flex-col gap-2">
        <TurnPanel />
        {state.rulesNote.trim() !== "" && <RulesNote text={state.rulesNote} collapsed />}
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
      <LobbyPanel />
      {state.rulesNote.trim() !== "" && <RulesNote text={state.rulesNote} />}
    </div>
  );
}

function configOf(state: GameState): FormatConfig {
  return { format: state.format, startingLife: state.settings.startingLife, rulesNote: state.rulesNote };
}

function sameConfig(a: FormatConfig, b: FormatConfig): boolean {
  return a.format === b.format && a.startingLife === b.startingLife && a.rulesNote === b.rulesNote;
}

function RulesNote({ text, collapsed = false }: { text: string; collapsed?: boolean }) {
  return (
    <details className="panel px-4 py-2 text-sm" open={!collapsed}>
      <summary className="cursor-pointer font-semibold text-gold-300">Recordatorios de mesa</summary>
      <p className="mt-2 whitespace-pre-wrap text-ink/90">{text}</p>
      <p className="mt-2 text-xs text-ink-muted">Solo de referencia: la app no aplica estas reglas.</p>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

function LobbyPanel() {
  const { state, me, code, nameOf, spectator, actions } = useRoom();
  const host = isHost(state, me.id);
  const seated = Object.keys(state.players).length;
  const warning = playerCountWarning(state.format, seated);
  const alone = host && seated <= 1;

  return (
    <section className="panel flex flex-col gap-4 p-4 sm:p-5">
      <div>
        <p className="label">Lobby</p>
        <h2 className="font-display text-xl font-semibold tracking-wide">Siéntense a la mesa</h2>
      </div>

      <InviteCard code={code} title={alone ? "¡Sala creada! Comparte el link" : "Invita a más jugadores"} />

      <SeatList />
      {warning && <p className="text-sm text-amber-200">{warning} Igual pueden jugar.</p>}

      {spectator ? (
        <p className="text-sm text-sky-200">Estás mirando la sala. Usa «Sentarme» arriba si quieres jugar.</p>
      ) : (
        <div className="border-t border-white/10 pt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="font-serif text-lg font-semibold">Tu mazo</h3>
            <button
              type="button"
              className="text-xs text-ink-muted underline hover:text-ink"
              onClick={() => void actions.watch()}
              title="Dejar tu asiento y quedarte mirando"
            >
              Solo mirar
            </button>
          </div>
          <DeckPanel />
        </div>
      )}

      {host ? (
        <HostConfig key={`${state.format}|${state.settings.startingLife}|${state.rulesNote}`} />
      ) : (
        <>
          <p className="text-sm">
            <strong>{FORMATS[state.format].name}</strong> · vida inicial {state.settings.startingLife}
            {FORMATS[state.format].teamLife ? " por equipo" : ""}
          </p>
          <p className="text-sm text-ink-muted">
            Esperando a que {state.hostId ? nameOf(state.hostId) : "el anfitrión"} empiece la partida…
          </p>
        </>
      )}
    </section>
  );
}

function SeatList() {
  const { state, me, actions, nameOf } = useRoom();
  const host = isHost(state, me.id);
  const players = playersBySeat(state);
  const bySeat = new Map(players.map((p) => [p.seatIndex, p]));
  const highest = players.reduce((max, p) => Math.max(max, p.seatIndex + 1), 0);
  const slots = Math.min(MAX_SEATS, Math.max(FORMATS[state.format].maxPlayers, highest));
  const teams = FORMATS[state.format].teamLife;
  const [busy, setBusy] = useState(false);

  async function move(userId: string, seatIndex: number) {
    setBusy(true);
    await actions.moveSeat(userId, seatIndex);
    setBusy(false);
  }

  return (
    <ol className="grid gap-1.5 sm:grid-cols-2">
      {Array.from({ length: slots }, (_, seat) => {
        const player = bySeat.get(seat);
        const canMove = player !== undefined && (host || player.userId === me.id);
        return (
          <li key={seat} className="flex items-center gap-2 rounded-lg bg-black/25 px-2.5 py-1.5 text-sm">
            <span className="w-14 shrink-0 text-xs text-ink-muted">
              Asiento {seat + 1}
              {teams && seat < 4 && <span className="block">{teamName(Math.floor(seat / 2))}</span>}
            </span>
            {player ? (
              <>
                <Avatar userId={player.userId} size="sm" />
                <span className={`min-w-0 flex-1 truncate font-semibold ${seatText(seat)}`}>{nameOf(player.userId)}</span>
                <KickButton userId={player.userId} />
              </>
            ) : (
              <span className="flex-1 text-ink-muted">libre</span>
            )}
            {canMove && (
              <span className="flex shrink-0 gap-0.5">
                <button
                  type="button"
                  className="btn btn-ghost size-10 p-0 md:size-7"
                  disabled={busy || seat === 0}
                  onClick={() => move(player.userId, seat - 1)}
                  aria-label="Subir de asiento"
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-ghost size-10 p-0 md:size-7"
                  disabled={busy || seat >= MAX_SEATS - 1}
                  onClick={() => move(player.userId, seat + 1)}
                  aria-label="Bajar de asiento"
                >
                  ↓
                </button>
              </span>
            )}
            {!player && me.id in state.players && (
              <button
                type="button"
                className="btn btn-ghost min-h-10 px-3 text-xs md:min-h-0 md:px-2 md:py-1"
                disabled={busy}
                onClick={() => move(me.id, seat)}
              >
                Sentarme aquí
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function HostConfig() {
  const { state, actions } = useRoom();
  const saved = configOf(state);
  const [config, setConfig] = useState<FormatConfig>(saved);
  const [busy, setBusy] = useState(false);
  const dirty = !sameConfig(config, saved);
  const valid = isValidLife(config.startingLife);

  async function run(start: boolean) {
    setBusy(true);
    const ok = dirty ? await actions.configure(config) : true;
    if (ok && start) await actions.start();
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-4 border-t border-white/10 pt-4">
      <FormatFields value={config} onChange={setConfig} showRulesNote disabled={busy} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary flex-1 py-3 text-base" disabled={busy || !valid} onClick={() => run(true)}>
          Empezar partida
        </button>
        {dirty && (
          <button type="button" className="btn btn-ghost py-3" disabled={busy || !valid} onClick={() => run(false)}>
            Guardar cambios
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Partida en curso
// ---------------------------------------------------------------------------

function TurnPanel() {
  const { state, me, sync, notify, ownerLabel } = useRoom();
  const ops = useCardOps();
  const [restarting, setRestarting] = useState(false);
  const active = state.turn.active;
  const mine = isActive(state, me.id);
  const myZones = state.zones[me.id];

  async function pass() {
    const error = await sync.send("turn.passed", { turn: state.turn.number });
    if (error) notify(error);
  }

  let headline = "Nadie tiene el turno";
  if (active?.kind === "team") headline = mine ? "Turno de tu equipo" : `Turno del ${ownerLabel(active)}`;
  else if (active) headline = mine ? "Te toca a ti" : `Le toca a ${ownerLabel(active)}`;

  return (
    <section className="panel flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 sm:px-4">
      <div className="flex items-baseline gap-2">
        <span className="label mb-0">Turno {state.turn.number}</span>
        <span className="font-serif text-lg font-semibold">{headline}</span>
        <DayNightBadge />
      </div>
      {/* grow (base auto): con flex-1 la base es 0 y en móvil no salta de línea y se encima. */}
      <div className="min-w-0 grow">
        <PhaseStrip />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {myZones?.battlefield.some((c) => c.tapped) && (
          <button type="button" className="btn btn-ghost px-3 py-1.5 text-xs" onClick={() => void ops.untapAll()}>
            Enderezar todo
          </button>
        )}
        {canControlTurn(state, me.id) && (
          <button type="button" className="btn btn-primary px-5 py-2" onClick={pass}>
            Pasar turno
          </button>
        )}
        {isHost(state, me.id) && (
          <button
            type="button"
            className="text-xs text-ink-muted underline hover:text-ink"
            onClick={() => setRestarting(true)}
            title="Reiniciar partida o cambiar formato"
          >
            Reiniciar…
          </button>
        )}
      </div>
      {restarting && <RestartDialog onClose={() => setRestarting(false)} />}
    </section>
  );
}

function PhaseStrip() {
  const { state, me, sync, notify } = useRoom();
  const seated = me.id in state.players;
  const current = state.turn.phase;

  async function setPhase(phase: Phase | null) {
    const error = await sync.send("phase.set", { phase });
    if (error) notify(error);
  }

  if (current === null) {
    return seated ? (
      <button type="button" className="btn btn-ghost px-3 py-1 text-xs" onClick={() => setPhase("untap")}>
        Mostrar fase
      </button>
    ) : null;
  }

  const index = PHASES.indexOf(current);
  const next = PHASES[index + 1];

  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Fase actual (solo etiqueta)">
        {PHASES.map((phase) => (
          <button
            key={phase}
            type="button"
            disabled={!seated}
            onClick={() => setPhase(phase)}
            aria-pressed={phase === current}
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
              phase === current ? "bg-gold-400 text-wood-950" : "bg-white/5 text-ink-muted hover:bg-white/10"
            }`}
          >
            {PHASE_LABELS[phase]}
          </button>
        ))}
      </div>
      {seated && (
        <div className="flex gap-3 text-xs">
          {next && (
            <button type="button" className="text-ink-muted underline hover:text-ink" onClick={() => setPhase(next)}>
              Siguiente fase →
            </button>
          )}
          <button type="button" className="text-ink-muted underline hover:text-ink" onClick={() => setPhase(null)}>
            Ocultar fase
          </button>
        </div>
      )}
    </div>
  );
}

function RestartDialog({ onClose }: { onClose: () => void }) {
  const { state, actions } = useRoom();
  const saved = configOf(state);
  const [config, setConfig] = useState<FormatConfig>(saved);
  const [busy, setBusy] = useState(false);

  async function restart() {
    setBusy(true);
    const ok = sameConfig(config, saved) ? true : await actions.configure(config);
    if (ok && (await actions.start())) onClose();
    setBusy(false);
  }

  // Portal: .panel usa backdrop-filter, que vuelve "fixed" relativo al panel.
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-2 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Reiniciar partida"
        className="panel max-h-[90dvh] w-full max-w-lg overflow-y-auto bg-felt-950 p-5 text-left"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-1 font-serif text-xl font-semibold">Reiniciar partida</h2>
        <p className="mb-4 text-sm text-ink-muted">
          Vidas y turno vuelven al inicio para todos. Acuérdense de estar de acuerdo antes 😉
        </p>
        <FormatFields value={config} onChange={setConfig} showRulesNote disabled={busy} />
        <div className="mt-4 border-t border-white/10 pt-4">
          <h3 className="mb-2 font-serif text-lg font-semibold">Tu mazo para la próxima</h3>
          <DeckPanel />
        </div>
        <p className="mt-4 text-xs text-ink-muted">
          ¿Los demás también quieren cambiar de mazo? «Volver al lobby» termina la partida y cada quien elige el
          suyo; después empiezas de nuevo.
        </p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = sameConfig(config, saved) ? true : await actions.configure(config);
              if (ok && (await actions.toLobby())) onClose();
              setBusy(false);
            }}
          >
            Volver al lobby
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={restart}
            disabled={busy || !isValidLife(config.startingLife)}
          >
            {busy ? "Reiniciando…" : "Reiniciar"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
