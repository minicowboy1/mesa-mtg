"use client";

import { useEffect, useRef } from "react";
import { useTableUI } from "@/components/cards/TableUI";
import { useCardInfo } from "@/lib/cards/store";
import { displayName } from "@/lib/cards/types";
import { teamName } from "@/lib/game/formats";
import type { LogPart } from "@/lib/game/state";
import { useRoom } from "./RoomContext";
import { seatText } from "./seatColors";

const time = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });

function CardName({ scryfallId }: { scryfallId: string }) {
  const { supabase } = useRoom();
  const ui = useTableUI();
  const card = useCardInfo(supabase, [scryfallId])(scryfallId);
  return (
    <span
      className="cursor-default font-semibold text-gold-300"
      onMouseEnter={() => ui.setPreview({ scryfallId, face: 0 })}
      onMouseLeave={() => ui.setPreview(null)}
    >
      {card ? displayName(card) : "una carta"}
    </span>
  );
}

function Part({ part }: { part: LogPart }) {
  const { state, nameOf } = useRoom();
  if (typeof part === "string") return <>{part}</>;
  if ("team" in part) return <strong className="font-semibold">{teamName(part.team)}</strong>;
  if ("card" in part) return <CardName scryfallId={part.card} />;
  return (
    <strong className={`font-semibold ${seatText(state.players[part.player]?.seatIndex)}`}>{nameOf(part.player)}</strong>
  );
}

/** Log de mesa: cada evento aplicado, con nombres resueltos al pintar. */
/** `bare`: sin barra de título (cuando la pone la hoja que lo contiene). */
export function LogPanel({ onClose, bare = false }: { onClose?: () => void; bare?: boolean }) {
  const { state } = useRoom();
  const listRef = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);
  const count = state.log.length;

  useEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [count]);

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      {!bare && (
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
          <h2 className="font-serif text-base font-semibold">Log de mesa</h2>
          {onClose && (
            <button type="button" className="btn btn-ghost px-3 py-1" onClick={onClose}>
              Cerrar
            </button>
          )}
        </div>
      )}
      <ol
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className={`flex-1 space-y-1.5 overflow-y-auto py-3 text-sm ${bare ? "px-1" : "px-4"}`}
        aria-live="polite"
      >
        {state.log.length === 0 && <li className="text-ink-muted">Todavía no pasa nada.</li>}
        {state.log.map((entry) => (
          <li key={entry.seq} className="leading-snug">
            <time className="mr-2 font-mono text-[11px] text-ink-muted" dateTime={entry.at}>
              {entry.at ? time.format(new Date(entry.at)) : ""}
            </time>
            {entry.parts.map((part, i) => (
              <Part key={i} part={part} />
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}
