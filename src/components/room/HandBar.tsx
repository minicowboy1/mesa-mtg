"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CardImage, CARD_WIDTH } from "@/components/cards/CardImage";
import { useCardOps, useTableUI } from "@/components/cards/TableUI";
import { useCardInfo } from "@/lib/cards/store";
import { cardImage, displayName, type CardInfo } from "@/lib/cards/types";
import type { PrivateCard } from "@/lib/room/hooks";
import { useRoom } from "./RoomContext";

/** En pantallas bajas (celular acostado, iPhone SE) la mano no se come la mesa. */
const SHORT_SCREEN_CARDS = "[@media(max-height:640px)]:[--w:3.75rem]!";

/** Mi mano: solo la veo yo (los demás ven el conteo en mi zona). */
export function HandBar() {
  const { state, me, mine, supabase } = useRoom();
  const zones = state.zones[me.id];
  const getCard = useCardInfo(
    supabase,
    mine.hand.map((c) => c.scryfallId),
  );
  // Las que ya estaban al abrir la mesa no se animan; las robadas después, sí.
  const [initial] = useState(() => new Set(mine.hand.map((c) => c.id)));
  // En el lobby no: al empezar la partida se reparte de nuevo.
  if (state.status !== "playing" || !zones || (zones.deckName === null && zones.library === 0 && zones.hand === 0)) {
    return null;
  }

  return (
    <section className="border-t border-white/10 bg-[#100e0c]/95 px-2 pb-1.5 pt-1.5 backdrop-blur sm:px-4" aria-label="Tu mano">
      <div className="mb-1 flex items-center gap-2 text-xs">
        <span className="font-semibold">
          Tu mano <span className="tabular-nums text-gold-300">({zones.hand})</span>
        </span>
        <span className="hidden text-ink-muted sm:inline">Clic o arrastra arriba para jugar. Mantén pulsado para otras zonas.</span>
        <span className="flex-1" />
        <DrawButton library={zones.library} />
        <ScryButton library={zones.library} />
        <LibraryButton library={zones.library} />
      </div>
      <div
        className={`flex snap-x snap-mandatory items-end gap-1.5 overflow-x-auto overscroll-x-contain scroll-px-2 pb-1 ${zones.hand > 0 ? "min-h-[calc(var(--w)*1.4)]" : ""} ${CARD_WIDTH.lg} ${SHORT_SCREEN_CARDS}`}
      >
        {mine.hand.length === 0 ? (
          <p className="self-center text-xs text-ink-muted">
            {zones.hand > 0 ? "Cargando tu mano…" : "Mano vacía. Roba para empezar."}
          </p>
        ) : (
          mine.hand.map((card) => (
            <HandCard key={card.id} card={card} info={getCard(card.scryfallId)} fresh={!initial.has(card.id)} />
          ))
        )}
      </div>
    </section>
  );
}

function DrawButton({ library }: { library: number }) {
  const ops = useCardOps();
  return (
    <button type="button" className="btn btn-ghost min-h-10 px-3 text-xs md:min-h-0 md:px-2 md:py-1" disabled={library === 0} onClick={() => void ops.draw(1)}>
      Robar
    </button>
  );
}

/** «Scry de vela»: ver la carta de arriba de la biblioteca sin robarla. */
function ScryButton({ library }: { library: number }) {
  const ui = useTableUI();
  return (
    <button
      type="button"
      className="btn btn-ghost min-h-10 px-3 text-xs md:min-h-0 md:px-2 md:py-1"
      disabled={library === 0}
      onClick={() => void ui.scryTop()}
      title="Ver la carta de arriba de tu biblioteca sin robarla"
    >
      Scry de vela
    </button>
  );
}

function LibraryButton({ library }: { library: number }) {
  const ui = useTableUI();
  return (
    <button type="button" className="btn btn-ghost min-h-10 px-3 text-xs md:min-h-0 md:px-2 md:py-1" onClick={ui.openLibrary}>
      Biblioteca ({library})
    </button>
  );
}

function flyToTable(from: DOMRect, src: string | null): Promise<void> {
  const el = document.createElement("div");
  const safe = src ? src.replace(/"/g, "") : "";
  el.style.cssText = [
    "position:fixed",
    "z-index:80",
    "pointer-events:none",
    `left:${from.left}px`,
    `top:${from.top}px`,
    `width:${from.width}px`,
    `height:${from.height}px`,
    "border-radius:8px",
    "background:#1a120c center/cover no-repeat",
    "box-shadow:0 16px 36px rgba(0,0,0,.5)",
    "transition:transform .32s cubic-bezier(.2,.7,.2,1),opacity .32s ease",
    safe ? `background-image:url("${safe}")` : "",
  ].join(";");
  document.body.appendChild(el);
  const table = document.querySelector("[data-table]");
  const dest = table?.getBoundingClientRect();
  const x = (dest ? dest.left + dest.width / 2 : window.innerWidth / 2) - (from.left + from.width / 2);
  const y = (dest ? dest.top + dest.height * 0.62 : window.innerHeight * 0.45) - (from.top + from.height / 2);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.remove();
      resolve();
    };
    el.addEventListener("transitionend", finish, { once: true });
    window.setTimeout(finish, 420);
    requestAnimationFrame(() => {
      el.style.transform = `translate(${x}px, ${y}px) scale(0.42) rotate(-6deg)`;
      el.style.opacity = "0.15";
    });
  });
}

function HandCard({ card, info, fresh }: { card: PrivateCard; info: CardInfo | null | undefined; fresh: boolean }) {
  const ui = useTableUI();
  const ops = useCardOps();
  const root = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const [hidden, setHidden] = useState(false);
  const open = () => ui.select({ source: "private", zone: "hand", cardId: card.id, scryfallId: card.scryfallId });
  const src = info ? (cardImage(info, 0)?.normal ?? null) : null;

  const playFrom = (rect: DOMRect | undefined) => {
    if (busy.current) return;
    busy.current = true;
    setHidden(true);
    const from = rect ?? root.current?.getBoundingClientRect();
    const flight = from ? flyToTable(from, src) : Promise.resolve();
    void ops.move(card.id, "battlefield").then((ok) => {
      busy.current = false;
      if (!ok) setHidden(false);
      return flight;
    });
  };

  return (
    <>
      <button
        ref={root}
        type="button"
        aria-label={info ? `Jugar ${displayName(info)}` : "Jugar carta"}
        className={`shrink-0 snap-start rounded-[4.5%] touch-pan-x transition-transform ${fresh ? "card-in" : ""} hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-gold-400 ${hidden ? "pointer-events-none opacity-0" : ""}`}
        onMouseEnter={() => ui.setPreview({ scryfallId: card.scryfallId, face: 0 })}
        onMouseLeave={() => ui.setPreview(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            playFrom(root.current?.getBoundingClientRect());
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setGhost(null);
          open();
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || busy.current) return;
          const origin = { x: e.clientX, y: e.clientY, id: e.pointerId };
          let dragging = false;
          let held = false;
          const timer = window.setTimeout(() => {
            if (!dragging) {
              held = true;
              setGhost(null);
              open();
            }
          }, 480);
          const move = (ev: PointerEvent) => {
            if (ev.pointerId !== origin.id || held) return;
            const dx = ev.clientX - origin.x;
            const dy = ev.clientY - origin.y;
            if (!dragging && dy < -16 && Math.abs(dy) > Math.abs(dx) + 4) {
              dragging = true;
              window.clearTimeout(timer);
              const canvas = document.querySelector("[data-table] canvas");
              if (canvas instanceof HTMLElement) canvas.style.pointerEvents = "none";
            } else if (!dragging && Math.hypot(dx, dy) > 12) {
              window.clearTimeout(timer);
            }
            if (dragging) {
              ev.preventDefault();
              setGhost({ x: ev.clientX, y: ev.clientY });
            }
          };
          const up = (ev: PointerEvent) => {
            if (ev.pointerId !== origin.id) return;
            window.clearTimeout(timer);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", up);
            const canvas = document.querySelector("[data-table] canvas");
            if (canvas instanceof HTMLElement) canvas.style.pointerEvents = "";
            setGhost(null);
            if (held) return;
            if (dragging) {
              const handTop = root.current?.closest("section")?.getBoundingClientRect().top ?? window.innerHeight;
              if (ev.clientY < handTop - 6) {
                playFrom(new DOMRect(ev.clientX - 48, ev.clientY - 70, 96, 134));
              }
              return;
            }
            if (Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < 12) {
              playFrom(root.current?.getBoundingClientRect());
            }
          };
          window.addEventListener("pointermove", move, { passive: false });
          window.addEventListener("pointerup", up);
          window.addEventListener("pointercancel", up);
        }}
      >
        <CardImage card={info} size="lg" />
      </button>
      {ghost &&
        createPortal(
          <div
            className={`pointer-events-none fixed z-[80] -translate-x-1/2 -translate-y-[60%] ${CARD_WIDTH.md}`}
            style={{ left: ghost.x, top: ghost.y }}
          >
            <CardImage card={info} size="md" className="-rotate-6 shadow-2xl" />
          </div>,
          document.body,
        )}
    </>
  );
}
