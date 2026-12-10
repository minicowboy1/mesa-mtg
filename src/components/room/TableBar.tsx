"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { BottomSheet } from "@/components/BottomSheet";
import { Modal } from "@/components/Modal";
import { MOBILE_QUERY, useMediaQuery } from "@/lib/room/hooks";
import { DeckDialog } from "./DeckPanel";
import { DiceButton } from "./Dice";
import { InviteCard } from "./InviteCard";
import { useRoom } from "./RoomContext";
import { useRoomUI } from "./RoomUI";
import { UndoButton } from "./UndoButton";

// Los diálogos pesados se descargan al abrirlos por primera vez, no con la mesa.
const CabinDialog = dynamic(() => import("./CabinDialog").then((m) => m.CabinDialog), { ssr: false });
const PlaymatDialog = dynamic(() => import("./PlaymatDialog").then((m) => m.PlaymatDialog), { ssr: false });
const TokenDialog = dynamic(() => import("./TokenDialog").then((m) => m.TokenDialog), { ssr: false });

/** Controles de cámara de la vista 3D. */
export interface CameraControls {
  turnLeft: () => void;
  turnRight: () => void;
  reset: () => void;
  /** Mira la tele de la cabaña. */
  tv: () => void;
}

interface MoreItem {
  label: string;
  hint?: string;
  run: () => void;
}

/**
 * Barra de acciones de la mesa (las dos vistas). En pantallas anchas, todo a
 * la vista como siempre. En el celular solo lo principal (Jugadores, Dados,
 * Mazo, Deshacer) y el resto dentro de «Más ⋯».
 */
export function TableBar({
  camera,
  playersOpen,
  onTogglePlayers,
  panelOpen,
  onTogglePanel,
  className = "",
}: {
  camera?: CameraControls;
  playersOpen: boolean;
  onTogglePlayers: () => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
  className?: string;
}) {
  const { state, me, spectator, code } = useRoom();
  const { view, setView, openLog, openChat, openHelp } = useRoomUI();
  const mobile = useMediaQuery(MOBILE_QUERY);
  const [deckOpen, setDeckOpen] = useState(false);
  const [matOpen, setMatOpen] = useState(false);
  const [cabinOpen, setCabinOpen] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const seated = me.id in state.players;
  const playing = state.status === "playing";
  const turnLabel = view === "2d" ? (panelOpen ? "Ocultar fases" : "Fases y turno") : panelOpen ? "Ocultar turno" : "Turno";

  const dialogs = (
    <>
      {deckOpen && <DeckDialog onClose={() => setDeckOpen(false)} />}
      {matOpen && <PlaymatDialog onClose={() => setMatOpen(false)} />}
      {cabinOpen && <CabinDialog onClose={() => setCabinOpen(false)} onWatch={camera?.tv} />}
      {tokenOpen && <TokenDialog onClose={() => setTokenOpen(false)} />}
      {inviteOpen && (
        <Modal title="Invitar a la mesa" onClose={() => setInviteOpen(false)}>
          <InviteCard code={code} compact />
        </Modal>
      )}
    </>
  );

  if (!mobile) {
    const small = "px-2 py-1 text-xs";
    return (
      <div className={`flex items-end justify-between gap-2 ${className}`}>
        <div className="pointer-events-auto flex flex-wrap gap-1">
          {camera && (
            <>
              <button type="button" className={`btn btn-ghost ${small}`} onClick={camera.turnLeft}>
                Girar
              </button>
              <button type="button" className={`btn btn-ghost ${small}`} onClick={camera.turnRight}>
                90°
              </button>
              <button type="button" className={`btn btn-ghost ${small}`} onClick={camera.reset} title="Atajo: Espacio. P: vista desde arriba">
                {spectator ? "Vista inicial" : "Mi asiento"}
              </button>
              <button type="button" className={`btn btn-ghost ${small}`} onClick={() => setCabinOpen(true)} title="Video en la tele y fotos en las paredes">
                Cabaña
              </button>
            </>
          )}
          {!spectator && (
            <>
              <button type="button" className={`btn btn-ghost ${small}`} onClick={() => setDeckOpen(true)}>
                Mazo
              </button>
              <button type="button" className={`btn btn-ghost ${small}`} onClick={() => setMatOpen(true)}>
                Tapete
              </button>
            </>
          )}
          {playing && seated && (
            <button type="button" className={`btn btn-ghost ${small}`} onClick={() => setTokenOpen(true)}>
              + Ficha
            </button>
          )}
          {seated && <DiceButton />}
          {seated && <UndoButton />}
        </div>
        <div className="pointer-events-auto flex flex-wrap justify-end gap-1">
          <button type="button" className={`btn btn-ghost ${small}`} onClick={onTogglePlayers}>
            {playersOpen ? "Ocultar jugadores" : "Jugadores"}
          </button>
          <button type="button" className={`btn btn-ghost ${small}`} onClick={onTogglePanel}>
            {turnLabel}
          </button>
        </div>
        {dialogs}
      </div>
    );
  }

  const more: MoreItem[] = [
    ...(camera
      ? [
          { label: "Girar la mesa", run: camera.turnLeft },
          { label: "Girar 90°", run: camera.turnRight },
          { label: spectator ? "Vista inicial" : "Mi asiento", run: camera.reset },
          { label: "Cabaña", hint: "Video en la tele y fotos", run: () => setCabinOpen(true) },
        ]
      : []),
    ...(playing && seated ? [{ label: "+ Ficha", hint: "Criaturas, tesoros, pistas…", run: () => setTokenOpen(true) }] : []),
    { label: turnLabel, run: onTogglePanel },
    ...(!spectator ? [{ label: "Tapete", hint: "Imagen o color de tu zona", run: () => setMatOpen(true) }] : []),
    { label: "Invitar", hint: "Código y link de la sala", run: () => setInviteOpen(true) },
    { label: "Log de mesa", run: openLog },
    { label: "Chat", hint: "Jugadores y espectadores", run: openChat },
    { label: view === "2d" ? "Cambiar a vista 3D" : "Cambiar a vista 2D", run: () => setView(view === "2d" ? "3d" : "2d") },
    { label: "Cómo se juega aquí", run: openHelp },
  ];
  const big = "min-h-11 px-2.5";

  return (
    <div className={`flex items-center gap-1 ${className}`}>
      <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1">
        <button
          type="button"
          className={`btn ${playersOpen ? "btn-primary" : "btn-ghost"} ${big}`}
          onClick={onTogglePlayers}
          aria-pressed={playersOpen}
        >
          Jugadores
        </button>
        {seated && <DiceButton className={big} />}
        {!spectator && (
          <button type="button" className={`btn btn-ghost ${big}`} onClick={() => setDeckOpen(true)}>
            Mazo
          </button>
        )}
        {seated && <UndoButton className="min-h-11 min-w-11 px-0" compact />}
      </div>
      <button
        type="button"
        className={`btn btn-ghost pointer-events-auto ${big}`}
        onClick={() => setMoreOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
      >
        Más ⋯
      </button>
      {moreOpen && (
        <BottomSheet title="Más opciones" onClose={() => setMoreOpen(false)} minimizable={false} backdrop>
          <ul className="grid grid-cols-2 gap-2">
            {more.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  className="btn btn-ghost flex min-h-14 w-full flex-col items-start justify-center rounded-xl px-3 py-2 text-left"
                  onClick={() => {
                    setMoreOpen(false);
                    item.run();
                  }}
                >
                  <span className="text-sm">{item.label}</span>
                  {item.hint && <span className="text-[11px] font-normal text-ink-muted">{item.hint}</span>}
                </button>
              </li>
            ))}
          </ul>
        </BottomSheet>
      )}
      {dialogs}
    </div>
  );
}
