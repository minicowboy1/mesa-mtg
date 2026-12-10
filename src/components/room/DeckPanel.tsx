"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/Modal";
import type { ImportFailure, ImportSuccess } from "@/lib/decks/import-types";
import type { Json } from "@/lib/supabase/database.types";
import { describeError, isMissingMigration } from "@/lib/room/errors";
import { useRoom } from "./RoomContext";

type SavedDeck = { id: string; name: string; command_label: string };

/**
 * Importar mi mazo pegando la lista (export de Moxfield, Arena o MTGO).
 * Lo importado también se guarda en la cuenta.
 */
export function DeckPanel({ onDone }: { onDone?: () => void }) {
  const { roomId, sync, state, me } = useRoom();
  const zones = state.zones[me.id];
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ImportFailure | null>(null);
  const [result, setResult] = useState<ImportSuccess | null>(null);
  const [libraryVersion, setLibraryVersion] = useState(0);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/decks/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, source: "list", text }),
      });
      const body = (await response.json()) as ImportSuccess | ImportFailure;
      if (body.ok) {
        sync.ingestRows(body.events);
        setResult(body);
        setLibraryVersion((version) => version + 1);
        onDone?.();
      } else {
        setError(body);
      }
    } catch {
      setError({ ok: false, code: "save_failed", message: "No se pudo importar. Revisa tu conexión." });
    } finally {
      setBusy(false);
    }
  }

  const playing = state.status === "playing";

  return (
    <div className="flex flex-col gap-3">
      {zones?.deckName && !result && (
        <p className="text-sm">
          Mazo actual: <strong>«{zones.deckName}»</strong>
          <span className="text-ink-muted"> · {zones.library} en la biblioteca</span>
        </p>
      )}

      <SavedDecks version={libraryVersion} onLoaded={() => onDone?.()} />

      <form onSubmit={submit} className="flex flex-col gap-2">
        <label>
          <span className="label">Lista. La primera carta es el comandante</span>
          <textarea
            className="field min-h-36 font-mono text-xs"
            placeholder={"1 Atraxa, Praetors' Voice\n1 Sol Ring\n1 Command Tower\n\nO márcalo tú:\nCommander\n1 Atraxa, Praetors' Voice\n\nDeck\n1 Sol Ring"}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <span className="mt-1 block text-xs text-ink-muted">
            Sin secciones, la primera carta va a la zona de mando y el resto al deck. Con Commander y Deck, se respeta lo que escribas.
          </span>
          <span className="mt-1 block text-xs text-ink-muted">
            ¿Tu mazo está en Moxfield? Usa Export → Copy for MTGA y pégalo aquí.
          </span>
        </label>
        {playing && zones?.deckName && (
          <p className="text-xs text-amber-200">Cargar otro mazo devuelve todas tus cartas y vuelve a barajar.</p>
        )}
        <button
          className="btn btn-primary py-2.5"
          disabled={busy || text.trim() === ""}
        >
          {busy ? "Importando… (Scryfall tarda unos segundos)" : "Importar mazo"}
        </button>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-300/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-100">
          {error.message}
        </div>
      )}

      {result && (
        <div className="rounded-lg border border-emerald-300/30 bg-emerald-950/30 px-3 py-2 text-sm">
          <p>
            Listo: <strong>«{result.deck.name}»</strong> · {result.deck.main} en la biblioteca
            {result.deck.sideboard > 0 && ` · ${result.deck.sideboard} en sideboard`}
            {result.deck.saved && " · guardado en tu cuenta"}
          </p>
          {result.deck.accountError && <p className="mt-1 text-xs text-rose-200">{result.deck.accountError}</p>}
          {result.deck.command.length > 0 && <p className="text-ink-muted">Comandante: {result.deck.command.join(", ")}</p>}
          {result.warnings.map((w) => (
            <p key={w} className="mt-1 text-xs text-amber-200">
              {w}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function SavedDecks({ version, onLoaded }: { version: number; onLoaded: () => void }) {
  const { roomId, supabase, sync, state } = useRoom();
  const [decks, setDecks] = useState<SavedDeck[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    void supabase
      .from("user_decks")
      .select("id, name, command_label")
      .order("updated_at", { ascending: false })
      .then(({ data, error: listError }) => {
        if (cancel) return;
        if (listError) {
          setReadError(
            isMissingMigration(listError)
              ? "Los mazos guardados todavía no están activados en Supabase (falta la migración)."
              : "No pude leer tus mazos guardados.",
          );
          return;
        }
        setReadError(null);
        setDecks(data ?? []);
      });
    return () => {
      cancel = true;
    };
  }, [supabase, version]);

  if (readError) return <p className="text-xs text-rose-200">{readError}</p>;
  if (decks.length === 0) {
    return (
      <p className="text-xs text-ink-muted">
        Lo que importes queda guardado en tu cuenta.{" "}
        <a href="/decks" target="_blank" rel="noopener" className="underline">
          Mis mazos
        </a>
      </p>
    );
  }

  async function load(id: string) {
    setBusy(id);
    setError(null);
    const { data, error: deckError } = await supabase
      .from("user_decks")
      .select("name, format, source, source_ref, cards")
      .eq("id", id)
      .maybeSingle();
    if (deckError || !data) {
      setError("No pude leer ese mazo.");
      setBusy(null);
      return;
    }
    const { data: saved, error: rpcError } = await supabase.rpc("save_deck", {
      p_room: roomId,
      p_name: data.name,
      p_format: data.format,
      p_source: data.source,
      p_source_ref: data.source_ref,
      p_cards: data.cards,
    });
    if (rpcError) setError(describeError(rpcError));
    else {
      const events = (saved as { events?: Json[] } | null)?.events ?? [];
      sync.ingestRows(events);
      onLoaded();
    }
    setBusy(null);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="label">En tu cuenta</p>
        <a href="/decks" target="_blank" rel="noopener" className="text-xs text-ink-muted underline hover:text-ink">
          Administrar
        </a>
      </div>
      <ul className="flex flex-col gap-1">
        {decks.map((deck) => (
          <li key={deck.id}>
            <button
              type="button"
              className="flex w-full items-baseline justify-between gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-left text-sm hover:bg-white/5 disabled:opacity-50"
              disabled={busy !== null}
              onClick={() => void load(deck.id)}
            >
              <span className="truncate font-semibold">{deck.name}</span>
              <span className="shrink-0 text-xs text-ink-muted">{busy === deck.id ? "Cargando…" : deck.command_label || "Usar"}</span>
            </button>
          </li>
        ))}
      </ul>
      {state.status === "playing" && <p className="text-xs text-ink-muted">Usar uno de estos reparte de nuevo.</p>}
      {error && <p className="text-xs text-rose-200">{error}</p>}
    </div>
  );
}

export function DeckDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Tu mazo" onClose={onClose}>
      <DeckPanel />
    </Modal>
  );
}
