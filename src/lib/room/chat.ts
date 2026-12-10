"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { BrowserSupabase } from "@/lib/supabase/client";
import type { RoomMessageRow } from "@/lib/supabase/database.types";
import { describeError } from "./errors";

// Chat de la sala: tabla room_messages (fuera del log de mesa, no cambia el
// estado del juego). RLS deja leer y escribir a sentados y espectadores.

export interface ChatMessage {
  id: number;
  userId: string | null;
  body: string;
  at: string;
}

const HISTORY = 100;
const KEEP = 300;
export const CHAT_MAX_LENGTH = 500;

function toMessage(row: RoomMessageRow): ChatMessage {
  return { id: Number(row.id), userId: row.user_id, body: row.body, at: row.created_at };
}

function merge(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return list;
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-KEEP);
}

export interface RoomChat {
  messages: ChatMessage[];
  /** Mensajes de otros que llegaron mientras el chat estaba cerrado. */
  unread: number;
  send: (body: string) => Promise<boolean>;
}

/** `open`: el chat está a la vista (lo que llega se da por leído). */
export function useRoomChat(
  supabase: BrowserSupabase,
  roomId: string,
  meId: string,
  open: boolean,
  onError: (message: string) => void,
): RoomChat {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Hasta qué id está leído; null hasta cargar el historial (que no cuenta como nuevo).
  const [readUpTo, setReadUpTo] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let channel: RealtimeChannel | null = null;

    const loadRecent = async () => {
      const { data, error } = await supabase
        .from("room_messages")
        .select("*")
        .eq("room_id", roomId)
        .order("id", { ascending: false })
        .limit(HISTORY);
      if (cancelled || error || !data) return;
      const recent = data.map(toMessage);
      setMessages((list) => merge(list, recent));
      setReadUpTo((read) => read ?? recent[0]?.id ?? 0);
    };

    // Tópico único por montaje (ver RoomSync.start).
    channel = supabase
      .channel(`room-chat:${roomId}:${Math.random().toString(36).slice(2)}`)
      .on<RoomMessageRow>(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "room_messages", filter: `room_id=eq.${roomId}` },
        (change) => setMessages((list) => merge(list, [toMessage(change.new)])),
      )
      .subscribe((status) => {
        // Al (re)conectar se recupera lo que haya llegado mientras tanto.
        if (status === "SUBSCRIBED") void loadRecent();
      });
    void loadRecent();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [supabase, roomId]);

  // Con el chat abierto, lo que llega queda leído (ajuste de estado durante el render).
  const lastId = messages.at(-1)?.id ?? 0;
  if (open && readUpTo !== null && lastId > readUpTo) setReadUpTo(lastId);

  const unread =
    open || readUpTo === null ? 0 : messages.filter((m) => m.id > readUpTo && m.userId !== meId).length;

  const send = useCallback(
    async (body: string) => {
      const text = body.trim();
      if (text === "") return false;
      const { data, error } = await supabase.rpc("send_chat_message", { p_room: roomId, p_body: text.slice(0, CHAT_MAX_LENGTH) });
      if (error || !data) {
        onError(describeError(error));
        return false;
      }
      const sent = toMessage(data);
      setMessages((list) => merge(list, [sent]));
      return true;
    },
    [supabase, roomId, onError],
  );

  return { messages, unread, send };
}
