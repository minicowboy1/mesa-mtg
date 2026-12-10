"use client";

import dynamic from "next/dynamic";
import { useRoomUI } from "./RoomUI";
import { Table2D } from "./table2d/Table2D";

// Three.js solo se descarga si alguien elige la vista 3D.
const TableWorld = dynamic(() => import("./TableWorld").then((m) => m.TableWorld), {
  ssr: false,
  loading: () => <p className="mt-20 animate-pulse text-center text-ink-muted">Cargando la mesa…</p>,
});

/**
 * La mesa en 3D (perspectiva) o 2D (zonas en HTML). Las dos leen el mismo
 * estado de la sala; cambiar de una a otra no toca el log.
 */
export function TableView() {
  const { view } = useRoomUI();
  // Sin alto mínimo: en un celular bajo (o acostado) con la mano abierta, el
  // contenedor recortaba la barra de la mesa (Jugadores, Dados, Mazo).
  return <div className="relative h-full">{view === "3d" ? <TableWorld /> : <Table2D />}</div>;
}
