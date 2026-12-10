"use client";

import { FORMATS } from "@/lib/game/formats";
import { Avatar } from "./Avatar";
import { useRoom } from "./RoomContext";
import { ViewToggle } from "./RoomUI";
import { ShareButton } from "./ShareButton";
import { UnreadBadge, type SideTab } from "./SidePanel";

const STATUS_LABEL = { connecting: "Conectando…", live: "En vivo", offline: "Reconectando…" } as const;
const STATUS_DOT = { connecting: "bg-amber-300", live: "bg-emerald-400", offline: "bg-rose-400 animate-pulse" } as const;

export function RoomHeader({
  panel,
  onTogglePanel,
  chatUnread,
  onHelp,
}: {
  panel: SideTab | null;
  onTogglePanel: (tab: SideTab) => void;
  chatUnread: number;
  onHelp: () => void;
}) {
  const { code, state, status, online, actions, spectator, spectators, nameOf } = useRoom();
  const seated = Object.keys(state.players);
  const onlineCount = seated.filter((id) => online.has(id)).length;
  const full = seated.length >= 6;

  function leave() {
    if (spectator) {
      void actions.leave();
      return;
    }
    const playing = state.status === "playing";
    if (window.confirm(playing ? "¿Levantarte de la mesa? Pierdes tu lugar y tus contadores." : "¿Salir de la sala?")) {
      void actions.leave();
    }
  }

  return (
    <header className="flex items-center gap-2 border-b border-white/10 bg-black/30 px-3 py-2 sm:gap-3 sm:px-4">
      {/* Sin <Link>: la mesa 3D no se desmonta bien en navegación de cliente. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="hidden font-serif text-lg font-bold text-gold-300 sm:block">
        MesaMTG
      </a>
      <span className="shrink-0 rounded-lg bg-black/40 px-2 py-1 font-mono text-base tracking-[0.12em] text-gold-300 sm:text-lg sm:tracking-[0.2em]">
        {code}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-semibold">{FORMATS[state.format].name}</p>
        <p className="flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-muted" title={STATUS_LABEL[status]}>
          <span className={`inline-block size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} aria-hidden />
          <span className="hidden sm:inline">{STATUS_LABEL[status]} ·</span>
          <span>
            {onlineCount}/{seated.length}
            <span className="hidden sm:inline"> conectados</span>
            <span className="sm:hidden"> en línea</span>
          </span>
          {spectators.length > 0 && (
            <span title={`Mirando: ${spectators.map(nameOf).join(", ")}`}>
              · {spectators.length} <span className="hidden sm:inline">{spectators.length === 1 ? "espectador" : "espectadores"}</span>
              <span className="sm:hidden">👁</span>
            </span>
          )}
        </p>
      </div>
      <ul className="hidden items-center -space-x-1 md:flex" aria-label="Jugadores sentados">
        {[...seated]
          .sort((a, b) => state.players[a].seatIndex - state.players[b].seatIndex)
          .map((id) => (
            <li key={id}>
              <Avatar userId={id} size="sm" />
            </li>
          ))}
      </ul>
      {spectator && (
        <>
          <span className="hidden rounded-full bg-sky-400/15 px-2 py-0.5 text-xs font-semibold text-sky-200 sm:inline">Espectador</span>
          <button
            type="button"
            className="btn btn-primary min-h-10 px-3 md:min-h-0"
            disabled={full}
            onClick={() => void actions.sit()}
            title={full ? "La mesa está llena" : "Tomar un asiento libre"}
          >
            Sentarme
          </button>
        </>
      )}
      <ViewToggle />
      <ShareButton code={code} className="hidden px-3 sm:inline-flex" />
      {/* En el celular, Ayuda y Log están en «Más ⋯» de la barra inferior. */}
      <button
        type="button"
        className="btn btn-ghost hidden size-8 p-0 md:inline-flex"
        onClick={onHelp}
        title="Cómo se juega aquí"
        aria-label="Ayuda"
      >
        ?
      </button>
      <button type="button" className="btn btn-ghost hidden px-3 md:inline-flex" onClick={() => onTogglePanel("log")}>
        {panel === "log" ? "Ocultar log" : "Log"}
      </button>
      <button
        type="button"
        className={`btn ${panel === "chat" ? "btn-primary" : "btn-ghost"} min-h-10 px-2 md:min-h-0 md:px-3`}
        onClick={() => onTogglePanel("chat")}
        aria-pressed={panel === "chat"}
        title="Chat de la mesa (también escriben los espectadores)"
      >
        <span aria-hidden className="md:hidden">💬</span>
        <span className="hidden md:inline">Chat</span>
        <span className="sr-only md:hidden">Chat</span>
        {chatUnread > 0 && panel !== "chat" && <UnreadBadge count={chatUnread} />}
      </button>
      <button type="button" className="btn btn-ghost min-h-10 px-3 md:min-h-0" onClick={leave} title="Salir de la sala">
        Salir
      </button>
    </header>
  );
}
