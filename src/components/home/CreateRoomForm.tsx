"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormatFields, defaultConfig, isValidLife, type FormatConfig } from "@/components/FormatFields";
import { describeError } from "@/lib/room/errors";
import { loadSupabaseBrowserClient } from "@/lib/supabase/client-lazy";

export function CreateRoomForm() {
  const router = useRouter();
  const [config, setConfig] = useState<FormatConfig>(() => defaultConfig("commander"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await (await loadSupabaseBrowserClient()).rpc("create_room", {
      p_format: config.format,
      p_settings: { startingLife: config.startingLife },
      p_rules_note: config.rulesNote,
    });
    if (error || !data) {
      setError(describeError(error));
      setBusy(false);
      return;
    }
    router.push(`/room/${data.code}`);
  }

  return (
    <form onSubmit={create} className="flex flex-col gap-4">
      <FormatFields value={config} onChange={setConfig} disabled={busy} />
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <button className="btn btn-primary py-3 text-base" disabled={busy || !isValidLife(config.startingLife)}>
        {busy ? "Creando…" : "Crear sala"}
      </button>
    </form>
  );
}
