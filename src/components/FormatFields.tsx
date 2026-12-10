"use client";

import { FormatEmblem } from "@/components/brand/Emblems";
import { FORMAT_IDS, FORMATS, playersLabel, type FormatId } from "@/lib/game/formats";

export interface FormatConfig {
  format: FormatId;
  startingLife: number;
  rulesNote: string;
}

export function defaultConfig(format: FormatId): FormatConfig {
  return { format, startingLife: FORMATS[format].defaultLife, rulesNote: FORMATS[format].defaultRulesNote };
}

/** Tarjeta visual de un formato (elegible o solo de muestra). */
export function FormatCard({ format, selected = false }: { format: FormatId; selected?: boolean }) {
  const info = FORMATS[format];
  return (
    <span
      className={`flex h-full peer-focus-visible:outline-2 peer-focus-visible:outline-gold-400 gap-3 rounded-xl border px-3 py-2.5 transition ${
        selected ? "border-gold-400 bg-gold-400/10 shadow-[0_0_0_1px_var(--color-gold-400)]" : "border-white/10 bg-black/20 hover:border-white/25"
      }`}
    >
      <span
        className={`flex size-10 shrink-0 items-center justify-center rounded-full border ${
          selected ? "border-gold-400/70 bg-gold-400/15 text-gold-300" : "border-white/10 bg-black/30 text-gold-400/80"
        }`}
      >
        <FormatEmblem format={format} className="size-6" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-display font-semibold tracking-wide">{info.name}</span>
        <span className="text-xs text-ink-muted">{info.summary}</span>
        <span className="mt-1 flex flex-wrap gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          <span className="rounded-full bg-white/5 px-1.5 py-0.5">{playersLabel(info)}</span>
          <span className="rounded-full bg-white/5 px-1.5 py-0.5">
            Vida {info.defaultLife}
            {info.teamLife ? " por equipo" : ""}
          </span>
        </span>
      </span>
    </span>
  );
}

export function isValidLife(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 999;
}

interface Props {
  value: FormatConfig;
  onChange: (next: FormatConfig) => void;
  showRulesNote?: boolean;
  disabled?: boolean;
}

/** Elegir formato y vida inicial. Cambiar de formato restablece sus valores por defecto. */
export function FormatFields({ value, onChange, showRulesNote = false, disabled = false }: Props) {
  return (
    <fieldset className="flex flex-col gap-4" disabled={disabled}>
      <div className="grid gap-2 sm:grid-cols-2">
        {FORMAT_IDS.map((id) => {
          const selected = value.format === id;
          return (
            <label key={id} className="cursor-pointer">
              <input
                type="radio"
                name="format"
                value={id}
                checked={selected}
                onChange={() => onChange(defaultConfig(id))}
                className="peer sr-only"
              />
              <FormatCard format={id} selected={selected} />
            </label>
          );
        })}
      </div>

      <label className="block max-w-48">
        <span className="label">{FORMATS[value.format].teamLife ? "Vida inicial por equipo" : "Vida inicial"}</span>
        <input
          className="field tabular-nums"
          type="number"
          inputMode="numeric"
          min={1}
          max={999}
          value={Number.isNaN(value.startingLife) ? "" : value.startingLife}
          onChange={(e) => onChange({ ...value, startingLife: e.target.valueAsNumber })}
          aria-invalid={!isValidLife(value.startingLife)}
        />
      </label>

      {showRulesNote && (
        <label className="block">
          <span className="label">Recordatorios de mesa (solo se muestran)</span>
          <textarea
            className="field min-h-20 text-sm"
            maxLength={2000}
            value={value.rulesNote}
            placeholder="Reglas de casa, recordatorios…"
            onChange={(e) => onChange({ ...value, rulesNote: e.target.value })}
          />
        </label>
      )}
    </fieldset>
  );
}
