"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { CABIN_PHOTO_SLOTS } from "@/lib/game/events";
import { proxiedImage } from "@/lib/image-proxy";
import { normalizePlaymatUrl } from "@/lib/playmat";
import { setCabinPrefs, useCabinPrefs } from "@/lib/room/cabinPrefs";
import { parseYouTube, youtubeThumbnail } from "@/lib/youtube";
import { useRoom } from "./RoomContext";

const SLOT_NAMES = ["Junto a la tele (izquierda)", "Junto a la tele (derecha)", "Sobre la chimenea", "Junto a la ventana"];

/**
 * Decorar la cabaña: el video de la tele y las fotos de los marcos. Lo ven
 * todos; silenciar u ocultar la tele es solo para ti.
 */
export function CabinDialog({ onClose, onWatch }: { onClose: () => void; onWatch?: () => void }) {
  const { state, me, sync, notify } = useRoom();
  const seated = me.id in state.players;
  const prefs = useCabinPrefs();
  const video = state.cabin.video;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = parseYouTube(input);

  async function setVideo(payload: { videoId: string | null; start?: number }) {
    setBusy(true);
    const error = await sync.send("cabin.video", payload);
    setBusy(false);
    if (error) notify(error);
    return !error;
  }

  return (
    <Modal title="La cabaña" onClose={onClose}>
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">📺 La tele</h3>
          {video && (
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/30 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={youtubeThumbnail(video.id)} alt="" className="h-12 w-20 rounded object-cover" />
              <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => setCabinPrefs({ muted: !prefs.muted })}>
                  {prefs.muted ? "🔈 Activar sonido" : "🔇 Silenciar"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost px-2 py-1 text-xs"
                  onClick={() => setCabinPrefs({ hiddenSeq: prefs.hiddenSeq === video.seq ? null : video.seq })}
                >
                  {prefs.hiddenSeq === video.seq ? "Mostrar en mi pantalla" : "Ocultar en mi pantalla"}
                </button>
                {onWatch && (
                  <button
                    type="button"
                    className="btn btn-ghost px-2 py-1 text-xs"
                    onClick={() => {
                      onWatch();
                      onClose();
                    }}
                  >
                    Ver la tele
                  </button>
                )}
                {seated && (
                  <button
                    type="button"
                    className="btn btn-ghost px-2 py-1 text-xs"
                    disabled={busy}
                    onClick={() => void setVideo({ videoId: null })}
                  >
                    Apagar para todos
                  </button>
                )}
              </div>
            </div>
          )}
          {seated ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!parsed) return;
                if (await setVideo({ videoId: parsed.id, start: parsed.start })) setInput("");
              }}
            >
              <label>
                <span className="label">{video ? "Cambiar el video" : "Link de YouTube"}</span>
                <input
                  className="field"
                  placeholder="https://youtu.be/…"
                  value={input}
                  inputMode="url"
                  autoComplete="off"
                  onChange={(e) => setInput(e.target.value)}
                />
              </label>
              {input.trim() !== "" && !parsed && <p className="text-sm text-rose-300">Ese link no es de un video de YouTube.</p>}
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-ink-muted">
                  Todos lo ven en la tele de la cabaña (vista 3D). Cada quien lo reproduce en su pantalla: puede ir unos segundos
                  adelantado o atrasado.
                </p>
                <button className="btn btn-primary shrink-0" disabled={busy || !parsed}>
                  Poner
                </button>
              </div>
            </form>
          ) : (
            !video && <p className="text-sm text-ink-muted">La tele está apagada. Los jugadores sentados pueden poner un video.</p>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">🖼 Fotos en las paredes</h3>
          <ul className="flex flex-col gap-2">
            {Array.from({ length: CABIN_PHOTO_SLOTS }, (_, slot) => (
              <PhotoSlot key={slot} slot={slot} current={state.cabin.photos[slot] ?? null} canEdit={seated} />
            ))}
          </ul>
          <p className="text-xs text-ink-muted">
            Link directo a una imagen (.jpg, .png, .webp). Los links de Google Drive (público), Dropbox e Imgur se convierten
            solos.
          </p>
        </section>
      </div>
    </Modal>
  );
}

function PhotoSlot({ slot, current, canEdit }: { slot: number; current: string | null; canEdit: boolean }) {
  const { sync, notify } = useRoom();
  const [input, setInput] = useState(current ?? "");
  const [status, setStatus] = useState<"loading" | "ok" | "error">(current ? "loading" : "error");
  const [busy, setBusy] = useState(false);
  const url = normalizePlaymatUrl(input);
  const dirty = (url ?? null) !== current;

  async function save(value: string | null) {
    setBusy(true);
    const error = await sync.send("cabin.photo", { slot, url: value });
    setBusy(false);
    if (error) notify(error);
    else if (value === null) setInput("");
  }

  return (
    <li className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/25 p-2">
      <div className="relative h-12 w-16 shrink-0 overflow-hidden rounded bg-black/40">
        {url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={url}
            src={proxiedImage(url)}
            alt=""
            onLoad={() => setStatus("ok")}
            onError={() => setStatus("error")}
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <span className="block text-[11px] text-ink-muted">{SLOT_NAMES[slot] ?? `Marco ${slot + 1}`}</span>
        {canEdit ? (
          <input
            className="field py-1 text-sm"
            placeholder="https://i.imgur.com/…jpg"
            value={input}
            inputMode="url"
            autoComplete="off"
            aria-label={`Foto: ${SLOT_NAMES[slot]}`}
            onChange={(e) => {
              setInput(e.target.value);
              setStatus("loading");
            }}
          />
        ) : (
          <span className="block truncate text-sm">{current ? "Con foto" : "Vacío"}</span>
        )}
        {url && status === "error" && <span className="text-[11px] text-rose-300">No es una imagen que se pueda mostrar.</span>}
      </div>
      {canEdit && (
        <div className="flex shrink-0 flex-col gap-1">
          {dirty && url && (
            <button type="button" className="btn btn-primary px-2 py-1 text-xs" disabled={busy || status !== "ok"} onClick={() => save(url)}>
              Colgar
            </button>
          )}
          {current && !dirty && (
            <button type="button" className="btn btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => save(null)}>
              Quitar
            </button>
          )}
        </div>
      )}
    </li>
  );
}
