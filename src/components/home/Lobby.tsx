import { CaretRight, SignOut } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { FormatEmblem } from "@/components/brand/Emblems";
import { FORMATS, isFormatId } from "@/lib/game/formats";
import { CreateRoomForm } from "./CreateRoomForm";
import { JoinRoomForm } from "./JoinRoomForm";
import { NameEditor } from "./NameEditor";
import { SiteNav } from "./SiteNav";

export interface LobbyRoom {
  id: string;
  code: string;
  format: string;
  status: string;
}

export interface LobbyDeck {
  id: string;
  name: string;
  command_label: string;
}

/** Inicio con sesión: crear sala, unirse por código y volver a tus mesas. */
export function Lobby({
  userId,
  displayName,
  rooms,
  decks,
  decksError,
}: {
  userId: string;
  displayName: string;
  rooms: LobbyRoom[];
  decks: LobbyDeck[];
  decksError: "missing" | "error" | null;
}) {
  const firstName = displayName.trim().split(/\s+/)[0];
  return (
    <>
      <SiteNav>
        <form action="/auth/signout" method="post">
          <button className="btn btn-ghost min-h-10 px-4" type="submit">
            <SignOut size={16} />
            Salir
          </button>
        </form>
      </SiteNav>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 pt-6 pb-12 sm:px-6 lg:pt-10">
        <header className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <h1 className="font-display text-3xl leading-tight font-bold text-ink sm:text-4xl">
            {firstName ? (
              <>
                Hola, <span className="text-gold-300">{firstName}</span>. ¿Armamos mesa?
              </>
            ) : (
              "¿Armamos mesa?"
            )}
          </h1>
          <div className="w-full md:max-w-sm">
            <NameEditor userId={userId} initialName={displayName} />
          </div>
        </header>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
          <aside className="flex flex-col gap-6 lg:order-2">
            <section className="felt-hero mx-[7px] rounded-2xl p-5 sm:p-6">
              <h2 className="mb-4 font-display text-xl font-semibold text-gold-300">¿Te pasaron un código?</h2>
              <JoinRoomForm />
            </section>

            <section className="panel p-5 sm:p-6">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-display text-xl font-semibold text-ink">Mis mazos</h2>
                <Link href="/decks" className="text-sm text-ink-muted underline hover:text-ink">
                  {decks.length > 0 ? "Administrar" : "Agregar"}
                </Link>
              </div>
              {decksError ? (
                <p className="mt-2 text-sm text-rose-200">
                  {decksError === "missing"
                    ? "Los mazos guardados todavía no están activados en Supabase (falta la migración)."
                    : "No pude leer tus mazos."}
                </p>
              ) : decks.length > 0 ? (
                <ul className="mt-4 flex flex-col gap-1.5">
                  {decks.map((deck) => (
                    <li key={deck.id} className="flex items-baseline justify-between gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm">
                      <span className="truncate font-semibold">{deck.name}</span>
                      {deck.command_label && <span className="truncate text-xs text-ink-muted">{deck.command_label}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-ink-muted">
                  Guarda tus mazos una vez y elígelos al sentarte en cualquier mesa.{" "}
                  <Link href="/decks" className="underline">
                    Agregar el primero
                  </Link>
                </p>
              )}
            </section>

            <section className="panel p-5 sm:p-6">
              <h2 className="font-display text-xl font-semibold text-ink">Tus mesas</h2>
              {rooms.length > 0 ? (
                <ul className="mt-4 flex flex-col gap-2">
                  {rooms.map((room) => (
                    <li key={room.id}>
                      <RoomLink room={room} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-ink-muted">Aún no tienes mesas abiertas.</p>
              )}
            </section>
          </aside>

          <section className="panel p-5 sm:p-7 lg:order-1">
            <h2 className="mb-5 font-display text-2xl font-semibold text-ink">Nueva mesa</h2>
            <CreateRoomForm />
          </section>
        </div>
      </main>
    </>
  );
}

function RoomLink({ room }: { room: LobbyRoom }) {
  const format = isFormatId(room.format) ? room.format : null;
  const playing = room.status === "playing";
  return (
    <Link
      href={`/room/${room.code}`}
      className="group flex min-h-14 items-center gap-3 rounded-xl border border-white/6 bg-white/[0.03] px-3 py-2 transition hover:border-gold-400/30 hover:bg-white/[0.06]"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gold-400/10 text-gold-400">
        {format && <FormatEmblem format={format} className="size-5" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-mono text-base tracking-[0.2em] text-gold-300">{room.code}</span>
        <span className="truncate text-xs text-ink-muted">{format ? FORMATS[format].name : room.format}</span>
      </span>
      <span
        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
          playing ? "bg-emerald-400/15 text-emerald-300" : "bg-white/6 text-ink-muted"
        }`}
      >
        {playing ? "En partida" : "En el lobby"}
      </span>
      <CaretRight size={16} className="shrink-0 text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-gold-300" />
    </Link>
  );
}
