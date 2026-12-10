"use client";

import { useEffect, useRef, useState } from "react";
import { CHAT_MAX_LENGTH, type RoomChat } from "@/lib/room/chat";
import { useRoom } from "./RoomContext";
import { seatText } from "./seatColors";

const time = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });

/** Chat de texto de la sala: escriben los jugadores sentados y los espectadores. */
export function ChatPanel({ chat }: { chat: RoomChat }) {
  const { state, me, nameOf } = useRoom();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);
  const count = chat.messages.length;

  useEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [count]);

  async function submit() {
    if (sending || draft.trim() === "") return;
    setSending(true);
    const ok = await chat.send(draft);
    setSending(false);
    if (ok) {
      setDraft("");
      stickToBottom.current = true;
    }
  }

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <ol
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="flex-1 space-y-2 overflow-y-auto px-4 py-3 text-sm"
        aria-live="polite"
      >
        {chat.messages.length === 0 && (
          <li className="text-ink-muted">Nadie ha escrito todavía. Los espectadores también pueden escribir aquí.</li>
        )}
        {chat.messages.map((message) => {
          const author = message.userId;
          const seated = author !== null ? state.players[author] : undefined;
          return (
            <li key={message.id} className="leading-snug">
              <div className="flex items-baseline gap-2">
                <strong className={`text-xs font-semibold ${seated ? seatText(seated.seatIndex) : "text-sky-200"}`}>
                  {author === null ? "Alguien" : author === me.id ? "Tú" : nameOf(author)}
                  {author !== null && !seated && <span className="font-normal text-ink-muted"> · espectador</span>}
                </strong>
                <time className="font-mono text-[10px] text-ink-muted" dateTime={message.at}>
                  {time.format(new Date(message.at))}
                </time>
              </div>
              <p className="whitespace-pre-wrap break-words">{message.body}</p>
            </li>
          );
        })}
      </ol>
      <form
        className="flex items-end gap-2 border-t border-white/10 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          className="field min-h-11 flex-1 resize-none py-2 text-sm"
          rows={1}
          maxLength={CHAT_MAX_LENGTH}
          placeholder="Escribe a la mesa…"
          aria-label="Mensaje para la mesa"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter envía; Shift+Enter hace salto de línea.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button type="submit" className="btn btn-primary min-h-11 px-4" disabled={sending || draft.trim() === ""}>
          Enviar
        </button>
      </form>
    </div>
  );
}
