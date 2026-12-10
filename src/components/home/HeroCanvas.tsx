"use client";

import { Pause, Play } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { createContext, use, useEffect, useState } from "react";

// Three.js se descarga aparte para que el texto y los botones salgan al instante.
const HeroScene = dynamic(() => import("./HeroScene").then((m) => m.HeroScene), { ssr: false });

const STORAGE_KEY = "mesamtg:portada-quieta";

const MotionContext = createContext<{ paused: boolean; toggle: () => void }>({ paused: false, toggle: () => {} });

/**
 * Guarda si la animación de la portada está en pausa. Arranca en pausa si el
 * sistema pide reducir movimiento o si la persona la pausó antes.
 */
export function HeroMotion({ children }: { children: React.ReactNode }) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {}
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preferencia del navegador, solo existe en el cliente
    setPaused(stored === null ? reduce : stored === "1");
  }, []);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-calm", paused);
    return () => document.documentElement.removeAttribute("data-calm");
  }, [paused]);

  const toggle = () =>
    setPaused((was) => {
      try {
        localStorage.setItem(STORAGE_KEY, was ? "0" : "1");
      } catch {}
      return !was;
    });

  return <MotionContext value={{ paused, toggle }}>{children}</MotionContext>;
}

export function HeroCanvas() {
  const { paused } = use(MotionContext);
  const [ready, setReady] = useState(false);

  // Three.js (~900 KB) no compite con el primer pintado: se pide cuando el
  // navegador queda libre. Mientras tanto se ve el fondo de la portada.
  useEffect(() => {
    const start = () => setReady(true);
    if ("requestIdleCallback" in window) {
      const handle = window.requestIdleCallback(start, { timeout: 1500 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = setTimeout(start, 400);
    return () => clearTimeout(handle);
  }, []);

  return ready ? <HeroScene paused={paused} /> : null;
}

export function MotionToggle() {
  const { paused, toggle } = use(MotionContext);
  const label = paused ? "Reanudar animación" : "Pausar animación";
  return (
    <button type="button" onClick={toggle} className="btn btn-ghost min-h-10 px-3 backdrop-blur" aria-pressed={paused} title={label}>
      {paused ? <Play size={16} weight="fill" /> : <Pause size={16} weight="fill" />}
      <span className="hidden sm:inline">{paused ? "Animar" : "Pausar"}</span>
      <span className="sr-only sm:hidden">{label}</span>
    </button>
  );
}
