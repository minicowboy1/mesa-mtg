"use client";

import { useState } from "react";
import { CARD_WIDTH, CardImage } from "@/components/cards/CardImage";
import { TokenFace } from "@/components/cards/TableCardView";
import { Modal } from "@/components/Modal";
import { useCardInfo } from "@/lib/cards/store";
import { cardGroup, displayName } from "@/lib/cards/types";
import { MANA_COLORS, type TokenKind, type TokenSpec } from "@/lib/game/events";
import { useRoom } from "./RoomContext";

type Draft = Omit<TokenSpec, "id" | "scryfallId">;

const KIND_LABELS: Record<TokenKind, string> = {
  creature: "Criatura",
  artifact: "Artefacto",
  enchantment: "Encantamiento",
  land: "Tierra",
  other: "Otro",
};
const COLOR_LABELS: Record<(typeof MANA_COLORS)[number], string> = {
  W: "Blanco",
  U: "Azul",
  B: "Negro",
  R: "Rojo",
  G: "Verde",
};

const PRESETS: Draft[] = [
  { name: "Soldado", kind: "creature", power: "1", toughness: "1", colors: ["W"], notes: "" },
  { name: "Zombi", kind: "creature", power: "2", toughness: "2", colors: ["B"], notes: "" },
  { name: "Goblin", kind: "creature", power: "1", toughness: "1", colors: ["R"], notes: "" },
  { name: "Saprolín", kind: "creature", power: "1", toughness: "1", colors: ["G"], notes: "" },
  { name: "Espíritu", kind: "creature", power: "1", toughness: "1", colors: ["W"], notes: "Vuela" },
  { name: "Tesoro", kind: "artifact", power: null, toughness: null, colors: [], notes: "{T}, sacrifícalo: agrega un maná de cualquier color." },
  { name: "Comida", kind: "artifact", power: null, toughness: null, colors: [], notes: "{2}, {T}, sacrifícalo: ganas 3 vidas." },
  { name: "Pista", kind: "artifact", power: null, toughness: null, colors: [], notes: "{2}, sacrifícala: roba una carta." },
];

function tokenId(): string {
  return `t-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

export function TokenDialog({ onClose }: { onClose: () => void }) {
  const { sync, notify } = useRoom();
  const [tab, setTab] = useState<"generic" | "scryfall">("generic");
  const [draft, setDraft] = useState<Draft>(PRESETS[0]);
  const [picked, setPicked] = useState<{ scryfallId: string; draft: Draft } | null>(null);
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);

  async function create(scryfallId: string | null, spec: Draft) {
    setBusy(true);
    const tokens = Array.from({ length: count }, () => ({ ...spec, id: tokenId(), scryfallId }));
    const error = await sync.send("token.created", { tokens });
    setBusy(false);
    if (error) notify(error);
    else onClose();
  }

  const valid = draft.name.trim() !== "";

  return (
    <Modal title="Crear ficha" onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/30 p-1 text-sm" role="tablist">
          {(["generic", "scryfall"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 font-semibold ${tab === t ? "bg-white/10 text-ink" : "text-ink-muted"}`}
            >
              {t === "generic" ? "Genérica" : "Buscar en Scryfall"}
            </button>
          ))}
        </div>

        {tab === "generic" ? (
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="flex flex-1 flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    className="btn btn-ghost px-2.5 py-1 text-xs"
                    onClick={() => setDraft(preset)}
                  >
                    {preset.name}
                    {preset.power && ` ${preset.power}/${preset.toughness}`}
                  </button>
                ))}
              </div>
              <label>
                <span className="label">Nombre</span>
                <input className="field" maxLength={60} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <div className="flex flex-wrap gap-3">
                <label>
                  <span className="label">Tipo</span>
                  <select
                    className="field"
                    value={draft.kind}
                    onChange={(e) => setDraft({ ...draft, kind: e.target.value as TokenKind })}
                  >
                    {Object.entries(KIND_LABELS).map(([kind, label]) => (
                      <option key={kind} value={kind}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="w-20">
                  <span className="label">Fuerza</span>
                  <input
                    className="field text-center"
                    maxLength={5}
                    value={draft.power ?? ""}
                    onChange={(e) => setDraft({ ...draft, power: e.target.value.trim() || null })}
                  />
                </label>
                <label className="w-20">
                  <span className="label">Resist.</span>
                  <input
                    className="field text-center"
                    maxLength={5}
                    value={draft.toughness ?? ""}
                    onChange={(e) => setDraft({ ...draft, toughness: e.target.value.trim() || null })}
                  />
                </label>
              </div>
              <fieldset>
                <legend className="label">Colores</legend>
                <div className="flex flex-wrap gap-1.5">
                  {MANA_COLORS.map((color) => {
                    const on = draft.colors.includes(color);
                    return (
                      <button
                        key={color}
                        type="button"
                        aria-pressed={on}
                        className={`btn px-2.5 py-1 text-xs ${on ? "btn-primary" : "btn-ghost"}`}
                        onClick={() =>
                          setDraft({ ...draft, colors: on ? draft.colors.filter((c) => c !== color) : [...draft.colors, color] })
                        }
                      >
                        {COLOR_LABELS[color]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <label>
                <span className="label">Notas (habilidades)</span>
                <input className="field" maxLength={200} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
              </label>
            </div>
            <div className={`flex shrink-0 flex-col items-center gap-2 ${CARD_WIDTH.lg}`}>
              <TokenFace token={{ ...draft, name: draft.name || "Ficha" }} />
              {draft.notes && <p className="max-w-[var(--w)] text-center text-[11px] text-ink-muted">{draft.notes}</p>}
            </div>
          </div>
        ) : (
          <ScryfallTokenSearch picked={picked?.scryfallId ?? null} onPick={setPicked} />
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-3">
          <label className="flex items-center gap-2 text-sm">
            Cantidad
            <input
              className="field w-20 text-center"
              type="number"
              min={1}
              max={20}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(20, Math.trunc(e.target.valueAsNumber) || 1)))}
            />
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || (tab === "generic" ? !valid : !picked)}
            onClick={() => {
              if (tab === "generic") void create(null, { ...draft, name: draft.name.trim() });
              else if (picked) void create(picked.scryfallId, picked.draft);
            }}
          >
            {busy ? "Creando…" : count === 1 ? "Crear ficha" : `Crear ${count} fichas`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ScryfallTokenSearch({
  picked,
  onPick,
}: {
  picked: string | null;
  onPick: (value: { scryfallId: string; draft: Draft }) => void;
}) {
  const { supabase } = useRoom();
  const [query, setQuery] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const getCard = useCardInfo(supabase, ids);

  async function search(event: React.FormEvent) {
    event.preventDefault();
    setState("loading");
    try {
      const response = await fetch(`/api/cards/tokens?q=${encodeURIComponent(query)}`);
      const body = (await response.json()) as { ok: boolean; message?: string; ids: string[] };
      setIds(body.ids);
      setMessage(body.ok ? "" : (body.message ?? "No se pudo buscar."));
      setState(body.ok ? "done" : "error");
    } catch {
      setMessage("No se pudo buscar. Revisa tu conexión.");
      setState("error");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={search} className="flex gap-2">
        <input
          className="field"
          placeholder="En inglés: soldier, treasure, zombie…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="btn btn-primary" disabled={query.trim().length < 2 || state === "loading"}>
          {state === "loading" ? "Buscando…" : "Buscar"}
        </button>
      </form>
      {state === "error" && <p className="text-sm text-rose-300">{message}</p>}
      {state === "done" && ids.length === 0 && <p className="text-sm text-ink-muted">Sin resultados.</p>}
      <div className={`flex max-h-[45dvh] flex-wrap gap-2 overflow-y-auto ${CARD_WIDTH.lg}`}>
        {ids.map((id) => {
          const info = getCard(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={picked === id}
              className={`rounded-[4.5%] ${picked === id ? "outline-3 outline-gold-400" : ""}`}
              disabled={!info}
              onClick={() =>
                info &&
                onPick({
                  scryfallId: id,
                  draft: {
                    name: displayName(info).slice(0, 60),
                    kind: cardGroup(info),
                    power: null,
                    toughness: null,
                    colors: [],
                    notes: "",
                  },
                })
              }
            >
              <CardImage card={info} size="lg" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
