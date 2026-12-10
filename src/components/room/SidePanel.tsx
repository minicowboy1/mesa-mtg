"use client";

import type { RoomChat } from "@/lib/room/chat";
import { ChatPanel } from "./ChatPanel";
import { LogPanel } from "./LogPanel";

export type SideTab = "log" | "chat";

/** Columna lateral (u hoja inferior en el celular) con el log de mesa y el chat. */
export function SidePanel({
  tab,
  onTab,
  onClose,
  chat,
}: {
  tab: SideTab;
  onTab: (tab: SideTab) => void;
  /** Sin él no hay botón «Cerrar» (cuando lo pone la hoja que lo contiene). */
  onClose?: () => void;
  chat: RoomChat;
}) {
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-white/10 px-3 py-2">
        <div role="tablist" aria-label="Log y chat" className="mr-auto flex gap-1">
          {(
            [
              ["log", "Log de mesa"],
              ["chat", "Chat"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => onTab(id)}
              className={`min-h-9 rounded-full px-3 text-sm font-semibold ${
                tab === id ? "bg-gold-400 text-wood-950" : "text-ink-muted hover:bg-white/5 hover:text-ink"
              }`}
            >
              {label}
              {id === "chat" && chat.unread > 0 && tab !== "chat" && <UnreadBadge count={chat.unread} />}
            </button>
          ))}
        </div>
        {onClose && (
          <button type="button" className="btn btn-ghost px-3 py-1" onClick={onClose}>
            Cerrar
          </button>
        )}
      </div>
      {tab === "log" ? <LogPanel bare /> : <ChatPanel chat={chat} />}
    </div>
  );
}

export function UnreadBadge({ count }: { count: number }) {
  return (
    <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold leading-5 text-white">
      {count > 9 ? "9+" : count}
      <span className="sr-only"> mensajes nuevos</span>
    </span>
  );
}
