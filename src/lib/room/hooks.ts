"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BrowserSupabase } from "@/lib/supabase/client";
import { RoomSync, type RoomSnapshot } from "./sync";

export function useRoomSync(
  supabase: BrowserSupabase,
  roomId: string,
  onError: (message: string) => void,
): { sync: RoomSync; snapshot: RoomSnapshot } {
  const [sync] = useState(() => new RoomSync(supabase, roomId));

  useEffect(() => {
    sync.setErrorHandler(onError);
  }, [sync, onError]);

  useEffect(() => {
    sync.start();
    return () => sync.stop();
  }, [sync]);

  const snapshot = useSyncExternalStore(sync.subscribe, sync.getSnapshot, sync.getSnapshot);
  return { sync, snapshot };
}

interface PresenceMeta {
  name?: string;
}

export interface PresenceInfo {
  online: ReadonlySet<string>;
  /** Nombres anunciados en presencia (reflejan cambios de nombre al instante). */
  names: Readonly<Record<string, string>>;
}

const EMPTY_PRESENCE: PresenceInfo = { online: new Set(), names: {} };

/** Quién está conectado a la sala, vía canal Realtime privado `room:<id>`. */
export function usePresence(supabase: BrowserSupabase, roomId: string, userId: string, name: string): PresenceInfo {
  const [presence, setPresence] = useState<PresenceInfo>(EMPTY_PRESENCE);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const nameRef = useRef(name);

  useEffect(() => {
    nameRef.current = name;
    void channelRef.current?.track({ name });
  }, [name]);

  useEffect(() => {
    const topic = `room:${roomId}`;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;

    void (async () => {
      // El tópico debe ser exactamente room:<id> (lo exige la política RLS),
      // así que primero se retira cualquier canal anterior con el mismo tópico.
      const stale = supabase.getChannels().filter((c) => c.topic === `realtime:${topic}`);
      await Promise.all(stale.map((c) => supabase.removeChannel(c)));
      if (cancelled) return;

      const ch = supabase.channel(topic, { config: { private: true, presence: { key: userId } } });
      channel = ch;
      channelRef.current = ch;
      ch.on("presence", { event: "sync" }, () => {
        const state = ch.presenceState<PresenceMeta>();
        const names: Record<string, string> = {};
        for (const [key, metas] of Object.entries(state)) {
          const announced = metas.at(-1)?.name;
          if (announced) names[key] = announced;
        }
        // Cada sync (también los de otros) traería un objeto nuevo y volvería a
        // pintar toda la mesa: solo se actualiza si cambió quién está o su nombre.
        setPresence((prev) => {
          const online = Object.keys(state);
          const sameNames = Object.keys(names).length === Object.keys(prev.names).length && Object.entries(names).every(([id, n]) => prev.names[id] === n);
          if (sameNames && online.length === prev.online.size && online.every((id) => prev.online.has(id))) return prev;
          return { online: new Set(online), names };
        });
      }).subscribe((status) => {
        if (status === "SUBSCRIBED") void ch.track({ name: nameRef.current });
      });
    })();

    return () => {
      cancelled = true;
      channelRef.current = null;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [supabase, roomId, userId]);

  return presence;
}

/** display_name de los usuarios dados (se recarga cuando cambia el conjunto). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useProfileNames(supabase: BrowserSupabase, userIds: readonly string[]): Record<string, string> {
  // Solo UUIDs: un id raro (presencia o log ajenos) haría fallar toda la consulta.
  const key = [...new Set(userIds)].filter((id) => UUID.test(id)).sort().join(",");
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    if (key === "") return;
    let cancelled = false;
    void supabase
      .from("profiles")
      .select("id, display_name")
      .in("id", key.split(","))
      .then(({ data }) => {
        if (cancelled || !data) return;
        setNames((prev) => ({ ...prev, ...Object.fromEntries(data.map((p) => [p.id, p.display_name])) }));
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, key]);

  return names;
}

/** Celular (y tablets chicas en vertical): menos de 768 px. */
export const MOBILE_QUERY = "(max-width: 767px)";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export interface PrivateCard {
  id: string;
  scryfallId: string;
  zone: "hand" | "sideboard" | "battlefield" | "graveyard" | "exile" | "command";
  faceDown: boolean;
}

export interface PrivateCards {
  hand: PrivateCard[];
  sideboard: PrivateCard[];
  /** scryfall_id de todas mis cartas fuera de la biblioteca (incluye las boca abajo). */
  byId: ReadonlyMap<string, string>;
}

const EMPTY_PRIVATE: PrivateCards = { hand: [], sideboard: [], byId: new Map() };

/**
 * Mis cartas fuera de la biblioteca. RLS solo deja leer las propias y nunca la
 * biblioteca. Se vuelve a leer cuando `version` (zonas ocultas) cambia.
 */
export function usePrivateCards(
  supabase: BrowserSupabase,
  roomId: string,
  userId: string,
  version: number,
): PrivateCards {
  const [cards, setCards] = useState<PrivateCards>(EMPTY_PRIVATE);
  const request = useRef(0);
  // Si la lectura falla (red), se reintenta sola: la mano no queda vieja
  // hasta el próximo cambio de zonas.
  const [retry, setRetry] = useState(0);
  const failures = useRef(0);

  useEffect(() => {
    const current = ++request.current;
    let timer: ReturnType<typeof setTimeout> | null = null;
    void supabase
      .from("room_cards")
      .select("id, scryfall_id, zone, face_down, position")
      .eq("room_id", roomId)
      .eq("owner_id", userId)
      .order("position", { ascending: true })
      .then(({ data, error }) => {
        if (current !== request.current) return;
        if (error || !data) {
          failures.current++;
          timer = setTimeout(() => setRetry((n) => n + 1), Math.min(30_000, 1_000 * 2 ** failures.current));
          return;
        }
        failures.current = 0;
        const list: PrivateCard[] = data.flatMap((row) =>
          row.zone === "library" ? [] : [{ id: row.id, scryfallId: row.scryfall_id, zone: row.zone, faceDown: row.face_down }],
        );
        setCards({
          hand: list.filter((c) => c.zone === "hand"),
          sideboard: list.filter((c) => c.zone === "sideboard"),
          byId: new Map(list.map((c) => [c.id, c.scryfallId])),
        });
      });
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [supabase, roomId, userId, version, retry]);

  return cards;
}
