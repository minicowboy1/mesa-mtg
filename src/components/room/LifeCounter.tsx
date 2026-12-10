"use client";

import { useRef, useState } from "react";
import type { Owner } from "@/lib/game/events";
import { canEditLife, lifeOf } from "@/lib/game/selectors";
import { ownerKey } from "@/lib/room/sync";
import { useRoom } from "./RoomContext";

/** sm: asiento compacto en el tapete (solo ±1). zone: zona de la vista 2D, botones de 44 px. */
type Size = "zone" | "lg" | "md" | "sm";

const NUMBER_SIZE: Record<Size, string> = {
  zone: "text-5xl",
  lg: "text-5xl sm:text-6xl",
  md: "text-4xl",
  sm: "text-lg",
};

/** Botones rápidos. Los toques seguidos se agrupan en un solo evento. */
const LOSS = [-5, -3, -1];
const GAIN = [1, 5];

export function LifeCounter({ owner, size = "md" }: { owner: Owner; size?: Size }) {
  const { state, me, sync, lifeOverlay } = useRoom();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const cancelled = useRef(false);

  const base = lifeOf(state, owner) ?? state.settings.startingLife;
  const life = base + (lifeOverlay[ownerKey(owner)] ?? 0);
  const playing = state.status === "playing";
  const editable = playing && canEditLife(state, me.id, owner);

  // Enter y Escape solo quitan el foco; el envío ocurre una vez, en onBlur.
  function submit() {
    setEditing(false);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const value = Number.parseInt(draft, 10);
    if (Number.isInteger(value) && value !== life && Math.abs(value) <= 9999) void sync.setLife(owner, value);
  }

  const number = editing ? (
    <input
      autoFocus
      className={`w-28 rounded-lg bg-black/40 text-center font-serif font-bold tabular-nums outline-2 outline-gold-400 ${NUMBER_SIZE[size]}`}
      inputMode="numeric"
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/[^\d-]/g, "").slice(0, 5))}
      onBlur={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") cancelled.current = true;
        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
      }}
      aria-label="Vida exacta"
    />
  ) : (
    <button
      type="button"
      disabled={!editable}
      onClick={() => {
        setDraft(String(life));
        setEditing(true);
      }}
      key={life}
      className={`life-bump min-w-[2.5ch] rounded-lg px-1 font-serif font-bold tabular-nums leading-none ${NUMBER_SIZE[size]} ${
        playing ? "" : "opacity-60"
      } ${editable ? "hover:bg-white/5" : "cursor-default"} ${life <= 0 ? "text-rose-300" : ""}`}
      title={editable ? "Toca para escribir la vida exacta" : undefined}
      aria-label={`Vida ${life}`}
    >
      {life}
    </button>
  );

  if (!editable) {
    return <div className="flex items-center justify-center">{number}</div>;
  }

  const step = (delta: number) => () => sync.adjustLife(owner, delta);

  if (size === "sm") {
    const button = "btn btn-ghost size-7 p-0 text-sm";
    return (
      <div className="flex items-center justify-center gap-1.5">
        <button type="button" className={button} onClick={step(-1)} aria-label="Restar 1">
          −
        </button>
        {number}
        <button type="button" className={button} onClick={step(1)} aria-label="Sumar 1">
          +
        </button>
      </div>
    );
  }

  const quick = (delta: number) => (
    <button
      key={delta}
      type="button"
      className={`btn btn-ghost p-0 tabular-nums ${
        size === "lg" ? "size-11 text-base" : size === "zone" ? "h-11 min-w-10 text-base" : "size-9 text-sm"
      }`}
      onClick={step(delta)}
      aria-label={delta > 0 ? `Sumar ${delta}` : `Restar ${-delta}`}
    >
      {delta > 0 ? `+${delta}` : `−${-delta}`}
    </button>
  );

  return (
    <div className="flex items-center justify-center gap-1">
      {LOSS.map(quick)}
      <span className="px-0.5">{number}</span>
      {GAIN.map(quick)}
    </div>
  );
}
