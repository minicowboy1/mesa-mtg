"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { proxiedImage } from "@/lib/image-proxy";
import { normalizePlaymatUrl } from "@/lib/playmat";
import { useRoom } from "./RoomContext";

/**
 * Tapete propio: imagen https de fondo en tu zona de la mesa. La vista previa
 * pasa por el mismo proxy que usa la textura 3D, así lo que ves es lo que queda.
 */
export function PlaymatDialog({ onClose }: { onClose: () => void }) {
  const { state, me, sync, notify } = useRoom();
  const current = state.players[me.id]?.playmat ?? "";
  const [input, setInput] = useState(current);
  const [status, setStatus] = useState<"loading" | "ok" | "error">(current ? "loading" : "error");
  const [busy, setBusy] = useState(false);
  const url = normalizePlaymatUrl(input);

  async function save(value: string | null) {
    setBusy(true);
    const error = await sync.send("playmat.set", { url: value });
    setBusy(false);
    if (error) notify(error);
    else onClose();
  }

  return (
    <Modal title="Tu tapete" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (url && status === "ok") void save(url);
        }}
      >
        <label>
          <span className="label">Link de la imagen</span>
          <input
            className="field"
            placeholder="https://i.imgur.com/…jpg"
            value={input}
            inputMode="url"
            autoComplete="off"
            onChange={(e) => {
              setInput(e.target.value);
              setStatus("loading");
            }}
          />
        </label>
        <p className="text-xs text-ink-muted">
          Link directo a una imagen (.jpg, .png, .webp) de hasta 10 MB. Los links para compartir de Google Drive
          (archivo público), Dropbox e Imgur se convierten solos. Todos en la mesa verán tu tapete.
        </p>

        {url && (
          <div className="relative aspect-[16/9] overflow-hidden rounded-xl border border-white/10 bg-black/40">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={url}
              src={proxiedImage(url)}
              alt="Vista previa del tapete"
              onLoad={() => setStatus("ok")}
              onError={() => setStatus("error")}
              className="h-full w-full object-cover"
            />
            {status === "loading" && (
              <p className="absolute inset-0 flex items-center justify-center text-sm text-ink-muted">Cargando…</p>
            )}
          </div>
        )}
        {input.trim() !== "" && !url && <p className="text-sm text-rose-300">Ese link no es válido (tiene que ser https).</p>}
        {url && status === "error" && (
          <p className="text-sm text-rose-300">
            Esa dirección no devolvió una imagen. Suele pasar con links de página: abre la imagen, clic derecho →
            «Copiar dirección de imagen», o súbela a imgur.com y pega ese link.
          </p>
        )}

        <div className="flex justify-end gap-2">
          {current && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save(null)}>
              Quitar tapete
            </button>
          )}
          <button className="btn btn-primary" disabled={busy || !url || status !== "ok"}>
            Guardar
          </button>
        </div>
      </form>
    </Modal>
  );
}
