"use client";

import { createContext, use } from "react";
import type { Owner } from "@/lib/game/events";
import type { GameState } from "@/lib/game/state";
import type { FormatConfig } from "@/components/FormatFields";
import type { PrivateCards } from "@/lib/room/hooks";
import type { RoomSync, SyncStatus } from "@/lib/room/sync";
import type { BrowserSupabase } from "@/lib/supabase/client";

export interface Me {
  id: string;
  name: string;
}

export interface RoomActions {
  configure: (config: FormatConfig) => Promise<boolean>;
  start: () => Promise<boolean>;
  toLobby: () => Promise<boolean>;
  moveSeat: (userId: string, seatIndex: number) => Promise<boolean>;
  leave: () => Promise<boolean>;
  /** Espectador → asiento libre. */
  sit: () => Promise<boolean>;
  /** Asiento → espectador (pierde su lugar). */
  watch: () => Promise<boolean>;
  /** Solo el anfitrión: saca a alguien (sentado o mirando) y no lo deja volver. Pide confirmación. */
  kick: (userId: string) => Promise<boolean>;
  /** Solo el anfitrión: deja volver a alguien expulsado. */
  readmit: (userId: string) => Promise<boolean>;
}

export interface RoomContextValue {
  roomId: string;
  code: string;
  me: Me;
  /** Entró a mirar: ve la mesa pero no tiene asiento ni acciones. */
  spectator: boolean;
  /** Conectados que no están sentados. */
  spectators: string[];
  state: GameState;
  status: SyncStatus;
  lifeOverlay: Readonly<Record<string, number>>;
  online: ReadonlySet<string>;
  sync: RoomSync;
  supabase: BrowserSupabase;
  /** Mi mano, sideboard e identidad de mis cartas boca abajo. */
  mine: PrivateCards;
  actions: RoomActions;
  nameOf: (userId: string) => string;
  ownerLabel: (owner: Owner) => string;
  notify: (message: string) => void;
}

export const RoomContext = createContext<RoomContextValue | null>(null);

export function useRoom(): RoomContextValue {
  const value = use(RoomContext);
  if (!value) throw new Error("useRoom debe usarse dentro de RoomClient");
  return value;
}
