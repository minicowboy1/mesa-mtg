"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FORMATS, isFormatId } from "@/lib/game/formats";
import { describeError } from "@/lib/room/errors";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

interface Props {
  code: string;
  format: string;
  hostName: string;
  playerCount: number;
  playing: boolean;
}

export function JoinScreen({ code, format, hostName, playerCount, playing }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<"join" | "watch" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = playerCount >= 6;

  async function enter(mode: "join" | "watch") {
    setBusy(mode);
    setError(null);
    const supabase = getSupabaseBrowserClient();
    const { error } =
      mode === "join"
        ? await supabase.rpc("join_room", { p_code: code })
        : await supabase.rpc("spectate_room", { p_code: code });
    if (error) {
      setError(describeError(error));
      setBusy(null);
      return;
    }
    router.refresh();
  }

  return (
    <section className="panel flex flex-col items-center gap-4 p-8 text-center">
      <p className="text-sm text-ink-muted">Sala</p>
      <p className="font-mono text-4xl tracking-[0.3em] text-gold-300">{code}</p>
      <p>
        Mesa de <strong>{hostName}</strong> · {isFormatId(format) ? FORMATS[format].name : format}
        <br />
        <span className="text-sm text-ink-muted">
          {playerCount} {playerCount === 1 ? "jugador" : "jugadores"} sentados
          {playing ? " · partida en curso" : ""}
        </span>
      </p>
      <button className="btn btn-primary px-8 py-3 text-base" onClick={() => enter("join")} disabled={busy !== null || full}>
        {full ? "Sala llena" : busy === "join" ? "Sentándote…" : "Sentarme a la mesa"}
      </button>
      <button className="btn btn-ghost px-6 py-2" onClick={() => enter("watch")} disabled={busy !== null}>
        {busy === "watch" ? "Entrando…" : "Solo mirar la partida"}
      </button>
      <p className="-mt-2 text-xs text-ink-muted">Como espectador ves la mesa y el log, pero no las manos.</p>
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <Link href="/" className="text-sm text-ink-muted underline">
        Volver al inicio
      </Link>
    </section>
  );
}
