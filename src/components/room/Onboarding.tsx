"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";

const STORAGE_KEY = "mesamtg:onboarding:v1";

const STEPS = [
  {
    title: "Robar y jugar",
    body: [
      "Toca tu mazo (o «Robar») para robar una carta. Tu mano solo la ves tú.",
      "En la mano: clic o arrastra una carta hacia arriba para jugarla. Mantén pulsado para mandarla a otra zona.",
    ],
  },
  {
    title: "Girar y mover",
    body: [
      "Toca una carta tuya en el campo para girarla o enderezarla. Mantén pulsado (o clic derecho) para moverla al cementerio, al exilio, a la mano…",
      "Vida, contadores y daño de comandante están en la zona de cada jugador (vista 2D) o en «Jugadores». ¿Te equivocaste? «Deshacer» (↶) revierte tu última acción.",
      "Arriba puedes cambiar entre la vista 2D (más clara en el celular) y la 3D.",
    ],
  },
  {
    title: "Ustedes son el árbitro",
    body: [
      "La app no aplica reglas de Magic: no sabe si una jugada es legal ni declara ganadores. Solo lleva la cuenta.",
      "Hablen como en la mesa de su casa. Todo queda en el log para revisarlo.",
    ],
  },
] as const;

/** ¿Ya vio la guía? Si el navegador no deja leer localStorage, no se muestra. */
export function onboardingSeen(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return true;
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, new Date().toISOString());
  } catch {
    // Modo privado o almacenamiento bloqueado: se volverá a mostrar, nada grave.
  }
}

/** Guía de 3 pasos la primera vez que alguien entra a una sala. */
export function Onboarding({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const current = STEPS[step];
  const last = step === STEPS.length - 1;

  function close() {
    markSeen();
    onClose();
  }

  return (
    <Modal title={`Bienvenido a la mesa · ${step + 1} de ${STEPS.length}`} onClose={close} layer="top">
      <div className="flex flex-col gap-4">
        <h3 className="font-display text-2xl font-semibold tracking-wide text-gold-300">{current.title}</h3>
        {current.body.map((line) => (
          <p key={line} className="text-ink/90">
            {line}
          </p>
        ))}
        <div className="flex justify-center gap-1.5" aria-hidden>
          {STEPS.map((s, i) => (
            <span key={s.title} className={`h-1.5 w-6 rounded-full ${i === step ? "bg-gold-400" : "bg-white/15"}`} />
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="text-sm text-ink-muted underline hover:text-ink" onClick={close}>
            Saltar
          </button>
          <div className="flex gap-2">
            {step > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => setStep(step - 1)}>
                Atrás
              </button>
            )}
            <button type="button" className="btn btn-primary px-5" onClick={() => (last ? close() : setStep(step + 1))}>
              {last ? "¡A jugar!" : "Siguiente"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
