"use client";

import { useEffect, useRef, useState } from "react";
import { coinFace } from "@/lib/game/reducer";
import type { LastRoll } from "@/lib/game/state";
import { useRoom } from "./RoomContext";
import { seatText } from "./seatColors";

const DICE = [
  { sides: 2, label: "Moneda" },
  { sides: 6, label: "d6" },
  { sides: 10, label: "d10" },
  { sides: 20, label: "d20" },
] as const;

const SHOW_MS = 4500;

/** Entero uniforme en 1..sides (crypto.getRandomValues existe también fuera de HTTPS). */
function rollDie(sides: number): number {
  const buffer = new Uint32Array(1);
  const limit = Math.floor(4294967296 / sides) * sides;
  do crypto.getRandomValues(buffer);
  while (buffer[0] >= limit);
  return (buffer[0] % sides) + 1;
}

/** Botón «Dados» con menú: moneda, d6, d10, d20 y cuántos tirar. */
export function DiceButton({ className = "px-2 py-1 text-xs" }: { className?: string }) {
  const { sync, notify } = useRoom();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);

  async function roll(sides: number) {
    const n = sides === 2 ? 1 : count;
    const rolls = Array.from({ length: n }, () => rollDie(sides));
    const result = rolls.reduce((a, b) => a + b, 0);
    setBusy(true);
    const error = await sync.send("dice.rolled", n === 1 ? { sides, result } : { sides, result, count: n, rolls });
    setBusy(false);
    if (error) notify(error);
    else setOpen(false);
  }

  return (
    <div className="relative">
      <button
        type="button"
        className={`btn btn-ghost ${className}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        🎲 Dados
      </button>
      {open && (
        <div className="panel absolute bottom-full left-0 z-30 mb-1 w-64 bg-felt-950 p-2">
          <div className="grid grid-cols-4 gap-1">
            {DICE.map((die) => (
              <button
                key={die.sides}
                type="button"
                disabled={busy}
                className="btn btn-primary min-h-11 px-0 py-2 text-xs md:min-h-0"
                onClick={() => roll(die.sides)}
              >
                {die.label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-1 text-xs text-ink-muted">
            <span className="mr-auto">Cuántos dados</span>
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={count === n}
                onClick={() => setCount(n)}
                className={`size-10 rounded-full font-semibold md:size-7 ${count === n ? "bg-gold-400 text-wood-950" : "bg-white/5 hover:bg-white/10"}`}
              >
                {n}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-ink-muted">La tirada sale en grande para todos y queda en el log.</p>
        </div>
      )}
    </div>
  );
}

/** Muestra en grande la tirada más reciente durante unos segundos. */
export function DiceResult() {
  const { state, nameOf } = useRoom();
  const roll = state.lastRoll;
  // Lo que ya estaba en el log al abrir la mesa no se vuelve a anunciar.
  const seenUntil = useRef(state.seq);
  const [visible, setVisible] = useState<LastRoll | null>(null);

  useEffect(() => {
    if (!roll || roll.seq <= seenUntil.current) return;
    seenUntil.current = roll.seq;
    setVisible(roll);
    const timer = setTimeout(() => setVisible((v) => (v?.seq === roll.seq ? null : v)), SHOW_MS);
    return () => clearTimeout(timer);
  }, [roll]);

  if (!visible) return null;
  const coin = visible.sides === 2 && (visible.count ?? 1) === 1;
  const player = state.players[visible.actorId];

  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center" role="status" aria-live="polite">
      <div key={visible.seq} className="dice-pop panel flex min-w-48 flex-col items-center gap-1 bg-felt-950/90 px-8 py-5 text-center">
        <p className="text-sm">
          <strong className={seatText(player?.seatIndex)}>{nameOf(visible.actorId)}</strong>{" "}
          {coin ? "lanzó una moneda" : `tiró ${(visible.count ?? 1) === 1 ? "un " : visible.count}d${visible.sides}`}
          {visible.label ? ` · ${visible.label}` : ""}
        </p>
        <p className="font-serif text-6xl font-bold tabular-nums text-gold-300">
          {coin ? coinFace(visible.result).replace(/^./, (c) => c.toUpperCase()) : visible.result}
        </p>
        {visible.rolls && visible.rolls.length > 1 && (
          <p className="font-mono text-sm text-ink-muted">{visible.rolls.join(" + ")}</p>
        )}
      </div>
    </div>
  );
}
