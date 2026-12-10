"use client";

import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/Modal";
import { deckToText, type ListCard } from "@/lib/decks/decklist";
import type { LibraryFailure, LibrarySaveSuccess } from "@/lib/decks/import-types";
import { DECK_BOARDS, type DeckBoard } from "@/lib/decks/types";
import { describeError, isMissingMigration } from "@/lib/room/errors";
import type { UserDeckRow } from "@/lib/supabase/database.types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Deck = Pick<UserDeckRow, "id" | "name" | "format" | "source" | "source_ref" | "command_label" | "cards" | "updated_at">;
type StoredCard = { id: string; qty: number; board: DeckBoard };

const MISSING = "Los mazos guardados todavía no están activados en Supabase: falta correr la migración de mazos.";

function storedCards(deck: Deck): StoredCard[] {
  if (!Array.isArray(deck.cards)) return [];
  return deck.cards.flatMap((raw) => {
    const card = raw as Partial<StoredCard> | null;
    if (!card || typeof card.id !== "string" || typeof card.qty !== "number") return [];
    if (!DECK_BOARDS.includes(card.board as DeckBoard)) return [];
    return [{ id: card.id, qty: card.qty, board: card.board as DeckBoard }];
  });
}

function countCards(deck: Deck): number {
  return storedCards(deck)
    .filter((c) => c.board !== "sideboard")
    .reduce((n, c) => n + c.qty, 0);
}

async function postLibrary(body: Record<string, unknown>): Promise<LibrarySaveSuccess | LibraryFailure> {
  try {
    const response = await fetch("/api/decks/library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json()) as LibrarySaveSuccess | LibraryFailure;
  } catch {
    return { ok: false, code: "save_failed", message: "No se pudo guardar. Revisa tu conexión." };
  }
}

/** «Mis mazos»: los mazos guardados en la cuenta, para crear, renombrar, editar y borrar. */
export function DeckLibrary() {
  const [decks, setDecks] = useState<Deck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Deck | null>(null);

  const reload = useCallback(async () => {
    const { data, error: readError } = await getSupabaseBrowserClient()
      .from("user_decks")
      .select("id, name, format, source, source_ref, command_label, cards, updated_at")
      .order("updated_at", { ascending: false });
    if (readError) {
      setError(isMissingMigration(readError) ? MISSING : describeError(readError));
      setDecks([]);
      return;
    }
    setError(null);
    setDecks(data);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde Supabase
    void reload();
  }, [reload]);

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <section className="panel p-4 sm:p-5">
        <h2 className="mb-1 font-display text-xl font-semibold tracking-wide text-gold-300">Tus mazos</h2>
        <p className="mb-4 text-sm text-ink-muted">
          Al sentarte en una mesa los eliges en «Tu mazo». Lo que importes en una sala también queda guardado aquí.
        </p>
        {error && (
          <p className="mb-3 rounded-lg border border-rose-300/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-100">{error}</p>
        )}
        {decks === null ? (
          <div className="h-24 animate-pulse rounded-lg bg-white/5" />
        ) : decks.length === 0 ? (
          !error && <p className="text-sm text-ink-muted">Todavía no tienes mazos guardados. Agrega uno abajo.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {decks.map((deck) => (
              <DeckRow key={deck.id} deck={deck} onChanged={reload} onEdit={() => setEditing(deck)} />
            ))}
          </ul>
        )}
      </section>

      <section className="panel p-4 sm:p-5">
        <h2 className="mb-3 font-display text-xl font-semibold tracking-wide text-gold-300">Agregar mazo</h2>
        <NewDeckForm onSaved={reload} />
      </section>

      {editing && (
        <EditListDialog
          deck={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

function DeckRow({ deck, onChanged, onEdit }: { deck: Deck; onChanged: () => Promise<void>; onEdit: () => void }) {
  const [mode, setMode] = useState<"view" | "rename" | "confirm-delete">("view");
  const [name, setName] = useState(deck.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === deck.name) {
      setMode("view");
      return;
    }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await getSupabaseBrowserClient().rpc("update_user_deck", { p_id: deck.id, p_name: trimmed });
    setBusy(false);
    if (rpcError) {
      setError(isMissingMigration(rpcError) ? MISSING : describeError(rpcError));
      return;
    }
    setMode("view");
    await onChanged();
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await getSupabaseBrowserClient().rpc("delete_user_deck", { p_id: deck.id });
    setBusy(false);
    if (rpcError) {
      setError(isMissingMigration(rpcError) ? MISSING : describeError(rpcError));
      setMode("view");
      return;
    }
    await onChanged();
  }

  const updated = new Date(deck.updated_at).toLocaleDateString("es", { day: "numeric", month: "short" });

  return (
    <li className="rounded-lg border border-white/10 bg-white/5 px-3 py-2">
      {mode === "rename" ? (
        <form onSubmit={rename} className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="label">Nombre del mazo</span>
            <input className="field" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn btn-primary" disabled={busy || name.trim() === ""}>
            {busy ? "Guardando…" : "Guardar"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              setName(deck.name);
              setMode("view");
            }}
          >
            Cancelar
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold">{deck.name}</p>
            <p className="truncate text-xs text-ink-muted">
              {deck.command_label ? `${deck.command_label} · ` : ""}
              {countCards(deck)} cartas · {deck.source === "moxfield" ? "Moxfield" : "Lista"} · {updated}
            </p>
          </div>
          {mode === "confirm-delete" ? (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-rose-200">¿Borrar «{deck.name}»?</span>
              <button type="button" className="btn btn-ghost text-rose-200" disabled={busy} onClick={() => void remove()}>
                {busy ? "Borrando…" : "Sí, borrar"}
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setMode("view")}>
                No
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-1 text-sm">
              <button type="button" className="btn btn-ghost px-3 py-1" disabled={busy} onClick={() => setMode("rename")}>
                Renombrar
              </button>
              <button type="button" className="btn btn-ghost px-3 py-1" disabled={busy} onClick={onEdit}>
                Editar lista
              </button>
              <button
                type="button"
                className="btn btn-ghost px-3 py-1 text-rose-200"
                disabled={busy}
                onClick={() => setMode("confirm-delete")}
              >
                Borrar
              </button>
            </div>
          )}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-rose-200">{error}</p>}
    </li>
  );
}

function EditListDialog({ deck, onClose, onSaved }: { deck: Deck; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    const cards = storedCards(deck);
    const ids = [...new Set(cards.map((c) => c.id))];
    void (async () => {
      const info = new Map<string, ListCard>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await getSupabaseBrowserClient()
          .from("scryfall_cache")
          .select("id, data")
          .in("id", ids.slice(i, i + 200));
        for (const row of data ?? []) {
          const card = row.data as { name?: unknown; set?: unknown; collectorNumber?: unknown } | null;
          if (!card || typeof card.name !== "string") continue;
          info.set(row.id, {
            name: card.name,
            set: typeof card.set === "string" ? card.set : null,
            collectorNumber: typeof card.collectorNumber === "string" ? card.collectorNumber : null,
          });
        }
      }
      if (!cancel) setText(deckToText(cards, info));
    })();
    return () => {
      cancel = true;
    };
  }, [deck]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!text?.trim()) return;
    setBusy(true);
    setError(null);
    const result = await postLibrary({ id: deck.id, source: "list", text });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onSaved();
  }

  return (
    <Modal title={`Editar «${deck.name}»`} onClose={onClose} wide>
      <form onSubmit={save} className="flex flex-col gap-2">
        <label>
          <span className="label">Lista (Commander, Deck y Sideboard)</span>
          {text === null ? (
            <div className="h-64 animate-pulse rounded-lg bg-white/5" />
          ) : (
            <textarea
              className="field min-h-72 font-mono text-xs"
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
            />
          )}
        </label>
        <p className="text-xs text-ink-muted">
          Cambia cantidades, agrega o quita líneas. Las mesas donde ya cargaste este mazo no cambian hasta que lo vuelvas a
          elegir.
        </p>
        {error && <p className="text-sm text-rose-200">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={busy || !text?.trim()}>
            {busy ? "Guardando… (Scryfall tarda unos segundos)" : "Guardar lista"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function NewDeckForm({ onSaved }: { onSaved: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LibrarySaveSuccess | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    const response = await postLibrary({ source: "list", text, name: name || undefined });
    setBusy(false);
    if (!response.ok) {
      setError(response.message);
      return;
    }
    setResult(response);
    setText("");
    setName("");
    await onSaved();
  }

  return (
    <div className="flex flex-col gap-3">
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
            ¿Tu mazo está en Moxfield? Usa Export → Copy for MTGA y pégalo aquí.
          </span>
        </label>
        <label>
          <span className="label">Nombre (opcional)</span>
          <input
            className="field"
            placeholder="Si lo dejas vacío, usamos el comandante"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <p className="text-xs text-ink-muted">Si ya tienes un mazo con ese nombre, se reemplaza.</p>
        <button
          className="btn btn-primary py-2.5"
          disabled={busy || text.trim() === ""}
        >
          {busy ? "Guardando… (Scryfall tarda unos segundos)" : "Guardar en mi cuenta"}
        </button>
      </form>
      {error && (
        <p className="rounded-lg border border-rose-300/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-100">{error}</p>
      )}
      {result && (
        <div className="rounded-lg border border-emerald-300/30 bg-emerald-950/30 px-3 py-2 text-sm">
          <p>
            Guardado: <strong>«{result.deck.name}»</strong> · {result.deck.main} cartas
            {result.deck.sideboard > 0 && ` · ${result.deck.sideboard} en sideboard`}
          </p>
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
