"use client";

import { useEffect, useState } from "react";
import { CARD_WIDTH, CardImage } from "@/components/cards/CardImage";
import { useTableUI } from "@/components/cards/TableUI";
import { useCardInfo } from "@/lib/cards/store";
import type { LastReveal } from "@/lib/game/state";
import { useRoom } from "./RoomContext";
import { seatText } from "./seatColors";

const SHOW_MS = 20000;

/** Cartas que alguien reveló de su biblioteca, a la vista de la mesa hasta cerrarlas. */
export function RevealResult() {
  const { state, me, nameOf, supabase } = useRoom();
  const ui = useTableUI();
  const reveal = state.lastReveal;
  // Lo que ya estaba en el log al abrir la mesa no se vuelve a mostrar.
  const [openedAt] = useState(state.seq);
  // seq de la revelación que se cerró o expiró.
  const [hidden, setHidden] = useState<number | null>(null);
  // Quien revela ya las tiene en su ventana para acomodarlas.
  const visible: LastReveal | null =
    reveal && reveal.seq > openedAt && reveal.actorId !== me.id && reveal.seq !== hidden ? reveal : null;
  const getCard = useCardInfo(supabase, visible?.cards ?? []);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setHidden(visible.seq), SHOW_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  if (!visible) return null;
  const player = state.players[visible.actorId];

  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-2" role="status" aria-live="polite">
      <div key={visible.seq} className="dice-pop panel pointer-events-auto max-w-full bg-felt-950/95 px-4 py-3">
        <div className="mb-2 flex items-center gap-3">
          <p className="mr-auto text-sm">
            <strong className={seatText(player?.seatIndex)}>{nameOf(visible.actorId)}</strong>{" "}
            {visible.cards.length === 1 ? "reveló la carta de arriba de su biblioteca" : `reveló ${visible.cards.length} cartas de su biblioteca`}
          </p>
          <button type="button" className="btn btn-ghost px-3 py-1 text-xs" onClick={() => setHidden(visible.seq)}>
            Cerrar
          </button>
        </div>
        <ol className={`flex max-w-[min(48rem,calc(100vw-3rem))] gap-2 overflow-x-auto pb-1 ${CARD_WIDTH.md}`}>
          {visible.cards.map((scryfallId, i) => (
            <li
              key={i}
              className="shrink-0"
              onMouseEnter={() => ui.setPreview({ scryfallId, face: 0 })}
              onMouseLeave={() => ui.setPreview(null)}
            >
              <CardImage card={getCard(scryfallId)} size="md" />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
