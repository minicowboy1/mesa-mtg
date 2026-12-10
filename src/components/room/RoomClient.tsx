"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BottomSheet } from "@/components/BottomSheet";
import { TableUIProvider } from "@/components/cards/TableUI";
import { Footer } from "@/components/Footer";
import type { FormatConfig } from "@/components/FormatFields";
import type { Owner } from "@/lib/game/events";
import { teamName } from "@/lib/game/formats";
import type { GameState } from "@/lib/game/state";
import { describeError } from "@/lib/room/errors";
import { useRoomChat } from "@/lib/room/chat";
import { useMediaQuery, usePresence, usePrivateCards, useProfileNames, useRoomSync } from "@/lib/room/hooks";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { useViewMode } from "@/lib/room/viewMode";
import { HandBar } from "./HandBar";
import { Onboarding, onboardingSeen } from "./Onboarding";
import { RoomContext, type Me, type RoomActions, type RoomContextValue } from "./RoomContext";
import { RoomHeader } from "./RoomHeader";
import { RoomUIContext, type RoomUIValue } from "./RoomUI";
import { SidePanel, type SideTab } from "./SidePanel";
import { TableView } from "./TableView";

interface Toast {
  id: number;
  message: string;
}

function knownUserIds(state: GameState): string[] {
  const ids = new Set(Object.keys(state.players));
  if (state.hostId) ids.add(state.hostId);
  for (const entry of state.log) {
    for (const part of entry.parts) if (typeof part === "object" && "player" in part) ids.add(part.player);
  }
  return [...ids];
}

export function RoomClient({ roomId, code, me }: { roomId: string; code: string; me: Me }) {
  // Al ser expulsado se desmonta la mesa entera (sync, presencia, chat): así
  // tampoco sigue apareciendo como espectador conectado.
  const [kicked, setKicked] = useState(false);
  const onKicked = useCallback(() => setKicked(true), []);
  if (kicked) return <KickedScreen code={code} />;
  return <RoomTable roomId={roomId} code={code} me={me} onKicked={onKicked} />;
}

function KickedScreen({ code }: { code: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <section className="panel flex flex-col items-center gap-4 p-8 text-center" role="alert">
          <p className="font-mono text-2xl tracking-[0.3em] text-gold-300">{code}</p>
          <p className="text-lg">El anfitrión te sacó de esta sala.</p>
          <p className="text-sm text-ink-muted">Para volver, pídele que te deje entrar de nuevo.</p>
          {/* Carga completa, como al salir: la mesa 3D no se desmonta bien en navegación de cliente. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className="btn btn-primary">
            Volver al inicio
          </a>
        </section>
      </main>
      <Footer />
    </div>
  );
}

function RoomTable({ roomId, code, me, onKicked }: { roomId: string; code: string; me: Me; onKicked: () => void }) {
  const supabase = getSupabaseBrowserClient();
  const [toasts, setToasts] = useState<Toast[]>([]);
  // Columna lateral (hoja en el celular): log de mesa o chat.
  const [panel, setPanel] = useState<SideTab | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const toastId = useRef(0);
  // Con pantalla ancha el log va en columna lateral; si no, en hoja inferior.
  const wide = useMediaQuery("(min-width: 1024px)");
  const [view, setView] = useViewMode();
  const ui = useMemo<RoomUIValue>(
    () => ({
      view,
      setView,
      openLog: () => setPanel("log"),
      openChat: () => setPanel("chat"),
      openHelp: () => setHelpOpen(true),
    }),
    [view, setView],
  );

  const notify = useCallback((message: string) => {
    const id = ++toastId.current;
    setToasts((list) => [...list.slice(-2), { id, message }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4500);
  }, []);

  const { sync, snapshot } = useRoomSync(supabase, roomId, notify);
  const { state } = snapshot;
  useEffect(() => sync.setKickHandler(me.id, onKicked), [sync, me.id, onKicked]);
  const presence = usePresence(supabase, roomId, me.id, me.name);
  const mine = usePrivateCards(supabase, roomId, me.id, state.zones[me.id]?.version ?? 0);
  const chat = useRoomChat(supabase, roomId, me.id, panel === "chat", notify);
  const userIds = useMemo(() => {
    const ids = new Set(knownUserIds(state));
    for (const message of chat.messages) if (message.userId) ids.add(message.userId);
    for (const id of presence.online) ids.add(id);
    return [...ids];
  }, [state, chat.messages, presence.online]);
  const profileNames = useProfileNames(supabase, userIds);

  const nameOf = useCallback(
    // Perfil primero: el nombre de presencia lo anuncia cada cliente y otro podría hacerse pasar por alguien.
    (userId: string) => profileNames[userId] ?? presence.names[userId] ?? (userId === me.id ? me.name : "Jugador"),
    [presence.names, profileNames, me],
  );

  const ownerLabel = useCallback(
    (owner: Owner) => (owner.kind === "team" ? teamName(owner.teamIndex) : nameOf(owner.userId)),
    [nameOf],
  );

  const actions = useMemo<RoomActions>(() => {
    async function call(run: () => PromiseLike<{ error: { message: string } | null }>): Promise<boolean> {
      const { error } = await run();
      if (error) notify(describeError(error));
      return error === null;
    }
    return {
      configure: (config: FormatConfig) =>
        call(() =>
          supabase.rpc("configure_room", {
            p_room: roomId,
            p_format: config.format,
            p_settings: { startingLife: config.startingLife },
            p_rules_note: config.rulesNote,
          }),
        ),
      start: () => call(() => supabase.rpc("start_game", { p_room: roomId })),
      toLobby: () => call(() => supabase.rpc("return_to_lobby", { p_room: roomId })),
      moveSeat: (userId: string, seatIndex: number) =>
        call(() => supabase.rpc("move_seat", { p_room: roomId, p_user: userId, p_seat_index: seatIndex })),
      leave: async () => {
        const seated = me.id in sync.getSnapshot().state.players;
        const ok = await call(() =>
          seated ? supabase.rpc("leave_room", { p_room: roomId }) : supabase.rpc("stop_spectating", { p_room: roomId }),
        );
        // Carga completa: desmontar la mesa 3D (overlays <Html> de drei) en una
        // navegación de cliente lanza removeChild y deja la transición a medias.
        if (ok) window.location.assign(new URL("/", window.location.origin).href);
        return ok;
      },
      sit: () => call(() => supabase.rpc("join_room", { p_code: code })),
      watch: () => call(() => supabase.rpc("watch_room", { p_room: roomId })),
      kick: async (userId: string) => {
        const seated = userId in sync.getSnapshot().state.players;
        const question = seated
          ? `¿Expulsar a ${nameOf(userId)}? Pierde su asiento y sus cartas salen de la mesa. No podrá volver a esta sala hasta que lo permitas.`
          : `¿Expulsar a ${nameOf(userId)}? Deja de mirar la partida y no podrá volver a esta sala hasta que lo permitas.`;
        if (!window.confirm(question)) return false;
        return call(() => supabase.rpc("kick_from_room", { p_room: roomId, p_user: userId }));
      },
      readmit: (userId: string) => call(() => supabase.rpc("readmit_to_room", { p_room: roomId, p_user: userId })),
    };
  }, [supabase, roomId, code, me.id, sync, notify, nameOf]);

  const loaded = state.seq > 0;
  const spectator = loaded && !(me.id in state.players);
  const spectators = useMemo(
    () => [...presence.online].filter((id) => !(id in state.players) && !state.banned.includes(id)).sort(),
    [presence.online, state.players, state.banned],
  );

  // Primera vez sentado en una sala (en este navegador): guía corta. «?» la vuelve a abrir.
  const [helpDismissed, setHelpDismissed] = useState(false);
  const showHelp = helpOpen || (loaded && !spectator && !helpDismissed && !onboardingSeen());

  // Memoizado: toasts, paneles y mensajes del chat vuelven a pintar RoomTable, pero
  // no deben repintar a todo consumidor de useRoom (la mesa 3D entera) si nada de esto cambió.
  const value = useMemo<RoomContextValue>(
    () => ({
      roomId,
      code,
      me,
      spectator,
      spectators,
      state,
      status: snapshot.status,
      lifeOverlay: snapshot.lifeOverlay,
      online: presence.online,
      sync,
      supabase,
      mine,
      actions,
      nameOf,
      ownerLabel,
      notify,
    }),
    [
      roomId,
      code,
      me,
      spectator,
      spectators,
      state,
      snapshot.status,
      snapshot.lifeOverlay,
      presence.online,
      sync,
      supabase,
      mine,
      actions,
      nameOf,
      ownerLabel,
      notify,
    ],
  );


  return (
    <RoomContext value={value}>
      <RoomUIContext value={ui}>
        <TableUIProvider>
          <div className="flex h-dvh flex-col">
            <RoomHeader
              panel={panel}
              onTogglePanel={(tab) => setPanel((open) => (open === tab ? null : tab))}
              chatUnread={chat.unread}
              onHelp={() => setHelpOpen(true)}
            />
            <div className="flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                <main className="relative min-h-0 flex-1 overflow-hidden">
                  {loaded ? (
                    <TableView />
                  ) : (
                    <p className="mt-20 animate-pulse text-center text-ink-muted">Cargando la mesa…</p>
                  )}
                </main>
                {loaded && <HandBar />}
              </div>
              <aside className={`${panel ? "hidden w-80 shrink-0 border-l border-white/10 bg-black/25 lg:flex" : "hidden"}`}>
                {panel && <SidePanel tab={panel} onTab={setPanel} onClose={() => setPanel(null)} chat={chat} />}
              </aside>
            </div>
            <Footer compact />
          </div>

          {panel && !wide && (
            <BottomSheet title={panel === "chat" ? "Chat de la mesa" : "Log de mesa"} onClose={() => setPanel(null)} maxHeight="h-[60dvh]">
              <SidePanel tab={panel} onTab={setPanel} chat={chat} />
            </BottomSheet>
          )}

          {showHelp && (
            <Onboarding
              onClose={() => {
                setHelpOpen(false);
                setHelpDismissed(true);
              }}
            />
          )}

          <div className="pointer-events-none fixed inset-x-0 bottom-10 z-[60] flex flex-col items-center gap-2 px-4">
            {toasts.map((toast) => (
              <div key={toast.id} role="status" className="panel pointer-events-auto px-4 py-2 text-sm text-rose-100">
                {toast.message}
              </div>
            ))}
          </div>
        </TableUIProvider>
      </RoomUIContext>
    </RoomContext>
  );
}
