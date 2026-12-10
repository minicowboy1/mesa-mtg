"use client";

import { useState } from "react";
import { seatsFrom } from "@/lib/game/reducer";
import { DESIGNATIONS, DESIGNATION_LABELS, type DayNight, type Designation, type LifeGroupMode } from "@/lib/game/events";
import { useRoom } from "./RoomContext";
import { seatText } from "./seatColors";

// Herramientas de mesa que en Tabletop Simulator son objetos sueltos (la moneda
// de Monarca, los comandos «drain X» del contador de vida). Aquí son eventos:
// cualquiera sentado las usa, quedan en el log y se deshacen. La app no decide
// quién debería tenerlas.

export const DESIGNATION_ICONS: Record<Designation, string> = { monarch: "👑", initiative: "🗺" };
const DAY_NIGHT_OPTIONS: { value: DayNight | null; label: string }[] = [
  { value: null, label: "—" },
  { value: "day", label: "☀ Día" },
  { value: "night", label: "☾ Noche" },
];

const LIFE_GROUP_BUTTONS: { mode: LifeGroupMode; label: (n: number) => string; hint: string }[] = [
  { mode: "opponents_lose", label: (n) => `Oponentes −${n}`, hint: "Cada oponente pierde X" },
  { mode: "drain", label: (n) => `Drenar ${n}`, hint: "Cada oponente pierde X y tú ganas lo que perdieron" },
  { mode: "everyone_loses", label: (n) => `Todos −${n}`, hint: "Todos pierden X, tú también" },
  { mode: "everyone_gains", label: (n) => `Todos +${n}`, hint: "Todos ganan X, tú también" },
];

/** Chips de Monarca/Iniciativa de un jugador (nada si no tiene ninguna). */
export function DesignationBadges({ userId, className = "" }: { userId: string; className?: string }) {
  const { state } = useRoom();
  const held = DESIGNATIONS.filter((d) => state.designations[d] === userId);
  if (held.length === 0) return null;
  return (
    <span className={`inline-flex shrink-0 gap-0.5 ${className}`}>
      {held.map((d) => (
        <span
          key={d}
          className="rounded-full bg-gold-400/20 px-1.5 text-[10px] font-semibold leading-4 text-gold-200"
          title={DESIGNATION_LABELS[d]}
        >
          {DESIGNATION_ICONS[d]} {DESIGNATION_LABELS[d]}
        </span>
      ))}
    </span>
  );
}

/** «☀ Día» / «☾ Noche» si la mesa ya entró en el ciclo. */
export function DayNightBadge({ className = "" }: { className?: string }) {
  const { state } = useRoom();
  if (state.status !== "playing" || state.dayNight === null) return null;
  return (
    <span className={`rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold ${className}`}>
      {state.dayNight === "day" ? "☀ Es de día" : "☾ Es de noche"}
    </span>
  );
}

/** Sección «Mesa» del panel de jugadores: vida en grupo, Monarca, Iniciativa y día/noche. */
export function TableEffects() {
  const { state, me, spectator } = useRoom();
  if (state.status !== "playing") return null;
  const seated = !spectator && me.id in state.players;
  return (
    <section className="rounded-xl border border-gold-400/25 bg-black/25 p-2" aria-label="Efectos de mesa">
      <h3 className="label mb-1">Mesa</h3>
      {seated && <LifeGroup />}
      <Designations editable={seated} />
      <DayNightPicker editable={seated} />
    </section>
  );
}

function LifeGroup() {
  const { sync, notify } = useRoom();
  const [amount, setAmount] = useState(1);
  const [busy, setBusy] = useState(false);

  async function send(mode: LifeGroupMode) {
    setBusy(true);
    const error = await sync.send("life.group", { mode, amount });
    setBusy(false);
    if (error) notify(error);
  }

  const step = (delta: number) => setAmount((n) => Math.max(1, Math.min(99, n + delta)));

  return (
    <div>
      <div className="flex items-center gap-1 text-xs">
        <span className="mr-auto text-ink-muted">Vida en grupo</span>
        <button
          type="button"
          className="size-10 rounded-full bg-white/5 text-base hover:bg-white/10 md:size-6 md:text-sm"
          onClick={() => step(-1)}
          disabled={amount <= 1}
          aria-label="Restar 1 a la cantidad"
        >
          −
        </button>
        <span className="w-7 text-center font-serif text-base font-bold tabular-nums text-gold-300" aria-live="polite">
          {amount}
        </span>
        <button
          type="button"
          className="size-10 rounded-full bg-white/5 text-base hover:bg-white/10 md:size-6 md:text-sm"
          onClick={() => step(1)}
          disabled={amount >= 99}
          aria-label="Sumar 1 a la cantidad"
        >
          +
        </button>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-1">
        {LIFE_GROUP_BUTTONS.map((b) => (
          <button
            key={b.mode}
            type="button"
            className="btn btn-ghost h-10 px-2 py-0 text-xs md:h-7 md:text-[11px]"
            disabled={busy}
            onClick={() => send(b.mode)}
            title={b.hint.replace("X", String(amount))}
          >
            {b.label(amount)}
          </button>
        ))}
      </div>
    </div>
  );
}

function Designations({ editable }: { editable: boolean }) {
  const { state, me, sync, notify, nameOf } = useRoom();
  const players = seatsFrom(state, me.id);

  async function give(kind: Designation, holder: string | null) {
    const error = await sync.send("designation.set", { kind, holder });
    if (error) notify(error);
  }

  return (
    <ul className="mt-2 flex flex-col gap-1.5 border-t border-white/10 pt-1.5">
      {DESIGNATIONS.map((kind) => {
        const holder = state.designations[kind] ?? null;
        return (
          <li key={kind} className="text-xs">
            <span className="flex items-center gap-1">
              <span aria-hidden>{DESIGNATION_ICONS[kind]}</span>
              <span className="font-semibold">{DESIGNATION_LABELS[kind]}</span>
              <span className="min-w-0 flex-1 truncate text-ink-muted">
                · {holder ? (holder === me.id ? "tú" : nameOf(holder)) : "nadie"}
              </span>
            </span>
            {editable && (
              <span className="mt-1 flex flex-wrap gap-1">
                {players.map((p) => {
                  const has = holder === p.userId;
                  return (
                    <button
                      key={p.userId}
                      type="button"
                      aria-pressed={has}
                      className={`h-9 rounded-full px-2.5 text-xs md:h-6 md:px-2 md:text-[11px] ${
                        has ? "bg-gold-400 font-semibold text-wood-950" : `bg-white/5 hover:bg-white/10 ${seatText(p.seatIndex)}`
                      }`}
                      onClick={() => give(kind, has ? null : p.userId)}
                      title={has ? `Quitar ${DESIGNATION_LABELS[kind]}` : `Dar ${DESIGNATION_LABELS[kind]}`}
                    >
                      {p.userId === me.id ? "Yo" : nameOf(p.userId)}
                    </button>
                  );
                })}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DayNightPicker({ editable }: { editable: boolean }) {
  const { state, sync, notify } = useRoom();

  async function set(value: DayNight | null) {
    const error = await sync.send("daynight.set", { value });
    if (error) notify(error);
  }

  if (!editable) {
    return state.dayNight === null ? null : (
      <p className="mt-2 border-t border-white/10 pt-1.5 text-xs">{state.dayNight === "day" ? "☀ Es de día" : "☾ Es de noche"}</p>
    );
  }
  return (
    <div className="mt-2 flex items-center gap-1 border-t border-white/10 pt-1.5 text-xs">
      <span className="mr-auto text-ink-muted">Día / noche</span>
      {DAY_NIGHT_OPTIONS.map((o) => (
        <button
          key={o.label}
          type="button"
          aria-pressed={state.dayNight === o.value}
          className={`h-9 rounded-full px-2.5 md:h-6 md:px-2 md:text-[11px] ${
            state.dayNight === o.value ? "bg-gold-400 font-semibold text-wood-950" : "bg-white/5 hover:bg-white/10"
          }`}
          onClick={() => set(o.value)}
          title={o.value === null ? "Todavía no se ha hecho de día" : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
