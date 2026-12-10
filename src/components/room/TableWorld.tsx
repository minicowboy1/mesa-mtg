"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useCardOps, useTableUI } from "@/components/cards/TableUI";
import { useCardInfoFor } from "@/components/cards/TableCardView";
import { cardGroup, cardImage, type BattlefieldGroup } from "@/lib/cards/types";
import { proxiedImage } from "@/lib/image-proxy";
import { attachmentsByHost } from "@/lib/game/attachments";
import { seatsFrom } from "@/lib/game/reducer";
import { commanderDamageMax, commanderDamageTotal, isActive, usesTeamLife } from "@/lib/game/selectors";
import { emptyZones, type PlayerState, type TableCard } from "@/lib/game/state";
import { CenterPanel } from "./CenterPanel";
import { Avatar } from "./Avatar";
import { DesignationBadges } from "./TableEffects";
import { RevealResult } from "./RevealResult";
import { DiceResult } from "./Dice";
import { LifeCounter } from "./LifeCounter";
import { COMMANDER_LETHAL, PlayersDock } from "./PlayersPanel";
import { TableBar } from "./TableBar";
import { RoomContext, useRoom } from "./RoomContext";
import { SEAT_HEX } from "./seatColors";
import { Boundary, configureTexture } from "./textures";
import { CabinRoom, TvChip, TvLayer, TvScreen, tvView } from "./Cabin";


type Cam = {
  target: THREE.Vector3;
  object: THREE.Object3D;
  update: () => void;
};

type CamApi = { turn: (dir: 1 | -1) => void; reset: () => void; toggleTop: () => void; tv: () => void };

const HOLD_MS = 450;
const HOLD_SLOP_PX = 8;

/**
 * Toque largo táctil. Se cancela si el dedo se mueve (está moviendo la cámara)
 * o si entra otro dedo (pinza): sin esto, mover la cámara empezando sobre una
 * carta abría su diálogo. Devuelve la función que lo cancela.
 */
function startHold(start: PointerEvent, onHold: () => void): () => void {
  const done = () => {
    clearTimeout(timer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerdown", onOther);
    window.removeEventListener("pointerup", done);
    window.removeEventListener("pointercancel", done);
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return done();
    if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > HOLD_SLOP_PX) done();
  };
  const onOther = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) done();
  };
  const timer = setTimeout(() => {
    done();
    onHold();
  }, HOLD_MS);
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onOther);
  window.addEventListener("pointerup", done);
  window.addEventListener("pointercancel", done);
  return done;
}

const MAT_W = 4.6;
const MAT_D = 2.45;
const GAP_X = 0.28;
const ROW = MAT_D / 2 + 0.42;

/** Con 5 o 6 jugadores la mesa es un pentágono o un hexágono, un tapete por lado. */
function isPolygon(count: number) {
  return count === 5 || count === 6;
}

/**
 * Geometría de la mesa poligonal: `seat` es la distancia del centro al centro
 * de cada tapete (lo justo para que las esquinas interiores de tapetes vecinos
 * no se toquen) y `apothem`/`radius` son la del borde de la mesa al centro de
 * un lado y a un vértice. Un lado queda siempre frente a ti (+z).
 */
function polygonTable(count: number) {
  const half = Math.PI / count;
  const seat = MAT_D / 2 + (MAT_W / 2 + GAP_X / 2) / Math.tan(half);
  const apothem = seat + MAT_D / 2 + 0.3;
  return { seat, apothem, radius: apothem / Math.cos(half), half };
}

function place(index: number, count: number) {
  if (count <= 1) return { x: 0, z: 0, rot: 0 };
  if (isPolygon(count)) {
    // Tú abajo; los demás siguen en el mismo sentido que en la mesa rectangular.
    const angle = (index * 2 * Math.PI) / count;
    const { seat } = polygonTable(count);
    return { x: seat * Math.sin(angle), z: seat * Math.cos(angle), rot: angle };
  }
  if (count === 2) {
    return index === 0 ? { x: 0, z: ROW, rot: 0 } : { x: 0, z: -ROW, rot: Math.PI };
  }
  const bottom = Math.ceil(count / 2);
  const pitch = MAT_W + GAP_X;
  if (index < bottom) {
    const span = (bottom - 1) * pitch;
    return { x: -span / 2 + index * pitch, z: ROW, rot: 0 };
  }
  const topCount = count - bottom;
  const topIndex = index - bottom;
  const span = (topCount - 1) * pitch;
  const fromLeft = topCount - 1 - topIndex;
  return { x: -span / 2 + fromLeft * pitch, z: -ROW, rot: Math.PI };
}

const CLOTH_W = MAT_W - 0.045;
const CLOTH_D = MAT_D - 0.045;

function zoneBox(x0: number, y0: number, x1: number, y1: number) {
  return {
    x: ((x0 + x1) / 2 - 0.5) * CLOTH_W,
    z: ((y0 + y1) / 2 - 0.5) * CLOTH_D,
    w: (x1 - x0) * CLOTH_W,
    h: (y1 - y0) * CLOTH_D,
  };
}

// El campo se divide en franjas por tipo (solo orden visual, no reglas).
const ZONES = {
  creatures: zoneBox(0.03, 0.04, 0.68, 0.235),
  artifacts: zoneBox(0.03, 0.235, 0.68, 0.43),
  enchantments: zoneBox(0.03, 0.43, 0.68, 0.62),
  lands: zoneBox(0.03, 0.66, 0.68, 0.95),
  life: zoneBox(0.71, 0.04, 0.97, 0.3),
  command: zoneBox(0.71, 0.35, 0.835, 0.61),
  exile: zoneBox(0.85, 0.35, 0.97, 0.61),
  library: zoneBox(0.71, 0.66, 0.835, 0.95),
  graveyard: zoneBox(0.85, 0.66, 0.97, 0.95),
};

/** Cuánto asoma por arriba cada carta anexada en 3D (unidades del tapete, antes de escalar). */
const ATTACH_PEEK = 0.11;

function pack(n: number, box: { x: number; z: number; w: number; h: number }, cardW: number, cardH: number) {
  if (n <= 0) return [];
  const cols = Math.max(1, Math.min(n, Math.floor((box.w * 0.92) / Math.max(cardW * 0.55, 0.2))));
  const rows = Math.ceil(n / cols);
  const gapX = Math.min(cardW * 0.92, (box.w * 0.9) / cols);
  const gapZ = Math.min(cardH * 0.72, (box.h * 0.88) / Math.max(rows, 1));
  return Array.from({ length: n }, (_, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? n - r * cols : cols;
    return {
      x: box.x + (c - (inRow - 1) / 2) * gapX,
      z: box.z + (r - (rows - 1) / 2) * gapZ,
    };
  });
}

const MAT_ZONES: [number, number, number, number, string, "strip" | "slot" | "life"][] = [
  [0.03, 0.04, 0.68, 0.235, "Criaturas", "strip"],
  [0.03, 0.235, 0.68, 0.43, "Artefactos", "strip"],
  [0.03, 0.43, 0.68, 0.62, "Encantamientos y otros", "strip"],
  [0.03, 0.66, 0.68, 0.95, "Tierras", "strip"],
  [0.71, 0.04, 0.97, 0.3, "Vida", "life"],
  [0.71, 0.35, 0.835, 0.61, "Mando", "slot"],
  [0.85, 0.35, 0.97, 0.61, "Exilio", "slot"],
  [0.71, 0.66, 0.835, 0.95, "Biblioteca", "slot"],
  [0.85, 0.66, 0.97, 0.95, "Cementerio", "slot"],
];

function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

const zoneTextures = new Map<string, THREE.CanvasTexture>();
/**
 * Tapete por defecto: paño de fieltro oscuro con un toque del color del
 * asiento, fibra, luz más clara al centro y las zonas como huecos suaves
 * (no líneas de plano), al estilo de los tapetes de las mesas de TTS.
 */
function zoneMatTexture(seatColor: string) {
  const cached = zoneTextures.get(seatColor);
  if (cached) return cached;
  const W = 2048;
  const H = 1080;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#121417";
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.13;
    g.fillStyle = seatColor;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
    // Fibra del paño: puntitos claros y oscuros muy tenues.
    for (let i = 0; i < 26000; i++) {
      g.fillStyle = i % 2 ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.09)";
      g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1);
    }
    const light = g.createRadialGradient(W * 0.45, H * 0.5, H * 0.1, W * 0.45, H * 0.5, W * 0.62);
    light.addColorStop(0, "rgba(255,240,215,0.07)");
    light.addColorStop(1, "rgba(0,0,0,0.42)");
    g.fillStyle = light;
    g.fillRect(0, 0, W, H);

    g.textBaseline = "top";
    for (const [x0, y0, x1, y1, label, kind] of MAT_ZONES) {
      const x = x0 * W + 6;
      const y = y0 * H + 6;
      const w = (x1 - x0) * W - 12;
      const h = (y1 - y0) * H - 12;
      if (kind === "strip") {
        roundRectPath(g, x, y, w, h, 22);
        g.fillStyle = "rgba(0,0,0,0.22)";
        g.fill();
        g.strokeStyle = "rgba(255,255,255,0.09)";
        g.lineWidth = 2;
        g.stroke();
        g.font = "600 22px system-ui, sans-serif";
        g.letterSpacing = "4px";
        g.fillStyle = "rgba(255,255,255,0.3)";
        g.fillText(label.toUpperCase(), x + 22, y + 16);
      } else if (kind === "life") {
        roundRectPath(g, x, y, w, h, 26);
        g.fillStyle = "rgba(0,0,0,0.3)";
        g.fill();
        g.strokeStyle = seatColor;
        g.globalAlpha = 0.45;
        g.lineWidth = 3;
        g.stroke();
        g.globalAlpha = 1;
      } else {
        // Hueco con forma de carta, centrado en su caja.
        const ch = h * 0.8;
        const cw = Math.min(ch * 0.714, w * 0.82);
        const cx = x + (w - cw) / 2;
        const cy = y + (h - ch) / 2 - 8;
        roundRectPath(g, cx, cy, cw, ch, 14);
        g.fillStyle = "rgba(0,0,0,0.3)";
        g.fill();
        g.setLineDash([14, 10]);
        g.strokeStyle = "rgba(255,255,255,0.16)";
        g.lineWidth = 2.5;
        g.stroke();
        g.setLineDash([]);
        g.font = "600 17px system-ui, sans-serif";
        g.letterSpacing = "3px";
        g.fillStyle = "rgba(255,255,255,0.32)";
        g.textAlign = "center";
        g.fillText(label.toUpperCase(), x + w / 2, cy + ch + 8);
        g.textAlign = "left";
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  zoneTextures.set(seatColor, tex);
  return tex;
}

function tableFootprint(count: number) {
  if (isPolygon(count)) {
    const { radius, half } = polygonTable(count);
    let x = 0;
    let z = 0;
    for (let k = 0; k < count; k += 1) {
      const a = half + (k * 2 * Math.PI) / count;
      x = Math.max(x, Math.abs(radius * Math.sin(a)));
      z = Math.max(z, Math.abs(radius * Math.cos(a)));
    }
    return { w: x * 2, d: z * 2 };
  }
  if (count <= 1) return { w: MAT_W + 0.7, d: MAT_D + 0.85 };
  const bottom = Math.max(1, count === 2 ? 1 : Math.ceil(count / 2));
  const span = (bottom - 1) * (MAT_W + GAP_X);
  return { w: span + MAT_W + 0.85, d: ROW * 2 + MAT_D + 0.55 };
}

function frameCamera(count: number, aspect: number, fovDeg: number) {
  const { w, d } = tableFootprint(count);
  const fov = (fovDeg * Math.PI) / 180;
  const half = Math.tan(fov / 2);
  const dist = Math.max(d / 0.9, w / (0.9 * Math.max(aspect, 0.6))) / (2 * half);
  return {
    pos: new THREE.Vector3(0, dist * 0.97, dist * 0.16),
    target: new THREE.Vector3(0, 0, 0),
  };
}

const HOME = frameCamera(4, 16 / 9, 34);
/** Cámara detrás de tu tapete (siempre el índice 0: seatsFrom te pone primero). */
function seatView(count: number) {
  const seat = place(0, count);
  return {
    // Lo bastante lejos para ver el tapete entero de lado a lado.
    pos: new THREE.Vector3(seat.x, 3.9, seat.z + MAT_D * 1.1),
    target: new THREE.Vector3(seat.x, 0, seat.z - 0.1),
  };
}

let backTexture: THREE.CanvasTexture | null = null;
function cardBackTexture() {
  if (backTexture) return backTexture;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 180;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#1c2744";
    g.fillRect(0, 0, 128, 180);
    g.strokeStyle = "#d7c4a2";
    g.lineWidth = 3;
    g.strokeRect(7, 7, 114, 166);
    g.strokeStyle = "#8d7344";
    g.lineWidth = 1;
    g.strokeRect(12, 12, 104, 156);
    g.strokeStyle = "#c6ad7a";
    g.beginPath();
    g.moveTo(64, 28);
    g.lineTo(100, 90);
    g.lineTo(64, 152);
    g.lineTo(28, 90);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(64, 48);
    g.lineTo(86, 90);
    g.lineTo(64, 132);
    g.lineTo(42, 90);
    g.closePath();
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  backTexture = tex;
  return tex;
}

// Cartas con cuerpo, como en Tabletop Simulator: esquinas redondeadas, un
// canto oscuro con grosor y una sombra suave que se abre cuando la carta se
// levanta al apuntarla. Las geometrías se comparten entre todas las cartas.
const CARD_W = 0.4;
const CARD_H = 0.56;
const CARD_RADIUS = 0.024;
const CARD_THICK = 0.012;
/** Cuánto sube la carta bajo el cursor. */
const HOVER_LIFT = 0.07;

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

let cardGeometries: { face: THREE.ShapeGeometry; body: THREE.ExtrudeGeometry; outline: THREE.ShapeGeometry } | null = null;
function cardGeometry() {
  if (cardGeometries) return cardGeometries;
  const face = new THREE.ShapeGeometry(roundedRect(CARD_W, CARD_H, CARD_RADIUS), 4);
  // ShapeGeometry pone las UV en coordenadas de la forma: se pasan a 0..1 para la imagen.
  const pos = face.attributes.position;
  const uv = face.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / CARD_W + 0.5, pos.getY(i) / CARD_H + 0.5);
  uv.needsUpdate = true;
  const body = new THREE.ExtrudeGeometry(roundedRect(CARD_W, CARD_H, CARD_RADIUS), {
    depth: CARD_THICK,
    bevelEnabled: false,
    curveSegments: 4,
  });
  const outline = new THREE.ShapeGeometry(roundedRect(CARD_W + 0.05, CARD_H + 0.05, CARD_RADIUS + 0.025), 4);
  cardGeometries = { face, body, outline };
  return cardGeometries;
}

/** Rectángulo redondeado con UV 0..1 (para pegarle una textura entera). */
function roundedPlane(w: number, h: number, r: number): THREE.ShapeGeometry {
  const geo = new THREE.ShapeGeometry(roundedRect(w, h, r), 6);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  uv.needsUpdate = true;
  return geo;
}

let matGeometries: { base: THREE.ExtrudeGeometry; cloth: THREE.ShapeGeometry; shadow: THREE.PlaneGeometry } | null = null;
/** Tapete con cuerpo: base redondeada del color del asiento con canto, y el paño encima. */
function matGeometry() {
  matGeometries ??= {
    base: new THREE.ExtrudeGeometry(roundedRect(MAT_W, MAT_D, 0.09), { depth: 0.012, bevelEnabled: false, curveSegments: 6 }),
    cloth: roundedPlane(CLOTH_W, CLOTH_D, 0.07),
    shadow: new THREE.PlaneGeometry(MAT_W * 1.16, MAT_D * 1.3),
  };
  return matGeometries;
}

let edgeMaterial: THREE.MeshStandardMaterial | null = null;
function cardEdgeMaterial() {
  edgeMaterial ??= new THREE.MeshStandardMaterial({ color: "#16120e", roughness: 0.7 });
  return edgeMaterial;
}

let shadowTexture: THREE.CanvasTexture | null = null;
/** Sombra difusa (rectángulo redondeado con desenfoque) en lugar de un rectángulo negro duro. */
function softShadowTexture() {
  if (shadowTexture) return shadowTexture;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 160;
  const g = canvas.getContext("2d");
  if (g) {
    g.filter = "blur(10px)";
    g.fillStyle = "rgba(0,0,0,0.85)";
    g.beginPath();
    g.roundRect(26, 26, 76, 108, 10);
    g.fill();
  }
  shadowTexture = new THREE.CanvasTexture(canvas);
  return shadowTexture;
}

/**
 * Carta bajo el cursor, para los atajos de teclado (T girar, F voltear).
 * Una sola a la vez: la última que recibió el puntero.
 */
const hoveredCardRef: {
  current: { id: string; tap?: () => void; flip?: () => void; unhover: () => void } | null;
} = { current: null };

type HoverEntry = NonNullable<(typeof hoveredCardRef)["current"]>;

function hoverCard(entry: HoverEntry) {
  if (hoveredCardRef.current && hoveredCardRef.current.id !== entry.id) hoveredCardRef.current.unhover();
  hoveredCardRef.current = entry;
  document.body.style.cursor = "pointer";
}

function unhoverCard(id: string) {
  if (hoveredCardRef.current?.id !== id) return;
  hoveredCardRef.current = null;
  document.body.style.cursor = "";
}

// Arrastrar cartas (como agarrar y soltar en TTS): solo con ratón y solo tus
// cartas. Mientras arrastras, la cámara no se mueve y la zona de destino de tu
// tapete se ilumina; al soltar se llama al mismo move_card que el menú.

/** Zonas de tu tapete donde se puede soltar una carta. «hand» = delante del tapete. */
export type DropZone = "battlefield" | "graveyard" | "exile" | "library" | "command" | "hand";

/** Zona bajo la carta que arrastras (para iluminarla); null si no hay arrastre. */
const dropHintRef: { current: DropZone | null } = { current: null };

function setDropHint(zone: DropZone | null) {
  dropHintRef.current = zone;
}

function setOrbitEnabled(controls: unknown, enabled: boolean) {
  if (controls && typeof controls === "object" && "enabled" in controls) {
    (controls as { enabled: boolean }).enabled = enabled;
  }
}

function setCursor(cursor: string) {
  document.body.style.cursor = cursor;
}

/** Punto de la mesa (y = 0) bajo el puntero, en coordenadas del mundo. */
function tablePoint(e: PointerEvent, canvas: HTMLElement, camera: THREE.Camera): THREE.Vector3 | null {
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
}

/** Qué zona de tu tapete hay en `local` (coordenadas del tapete). */
function dropZoneAt(local: THREE.Vector3): DropZone | null {
  const inside = (b: { x: number; z: number; w: number; h: number }) =>
    Math.abs(local.x - b.x) <= b.w / 2 + 0.04 && Math.abs(local.z - b.z) <= b.h / 2 + 0.04;
  if (local.z > MAT_D / 2 && local.z < MAT_D / 2 + 1.6 && Math.abs(local.x) < MAT_W / 2 + 0.3) return "hand";
  if (Math.abs(local.x) > MAT_W / 2 || Math.abs(local.z) > MAT_D / 2) return null;
  if (inside(ZONES.graveyard)) return "graveyard";
  if (inside(ZONES.exile)) return "exile";
  if (inside(ZONES.library)) return "library";
  if (inside(ZONES.command)) return "command";
  return "battlefield";
}

/** Movimiento que pide una carta soltada en una zona (o qué hacer con una ficha). */
export interface CardDrag {
  /** Zona de donde viene (soltarla ahí mismo no hace nada). */
  from: DropZone;
  drop: (zone: DropZone) => void;
}

function TexMaterial({ url }: { url: string }) {
  const tex = useLoader(THREE.TextureLoader, url, configureTexture);
  return <meshStandardMaterial map={tex} roughness={0.62} />;
}

/**
 * Textura de carta: primero directo a Scryfall; si el navegador la rechaza
 * (WebGL exige CORS), se reintenta por el proxy propio; si tampoco, color liso.
 */
function CardMaterial({
  url,
  faceDown,
  token,
}: {
  url: string | null;
  faceDown: boolean;
  token?: TableCard["token"] | null;
}) {
  if (token && !faceDown && !url) return <TokenMaterial token={token} />;
  if (!url && faceDown) return <meshStandardMaterial map={cardBackTexture()} roughness={0.7} />;
  if (!url) return <meshStandardMaterial color="#3a342c" roughness={0.8} />;
  const flat = <meshStandardMaterial color="#3a342c" roughness={0.8} />;
  const loading = <meshStandardMaterial color="#141414" roughness={0.9} />;
  return (
    <Boundary
      fallback={
        <Boundary fallback={flat}>
          <Suspense fallback={loading}>
            <TexMaterial url={proxiedImage(url)} />
          </Suspense>
        </Boundary>
      }
    >
      <Suspense fallback={loading}>
        <TexMaterial url={url} />
      </Suspense>
    </Boundary>
  );
}

const TOKEN_FILL: Record<string, string> = { W: "#e9e2c8", U: "#3b6fb0", B: "#3a3238", R: "#b0402f", G: "#2f7a45" };
const tokenTextures = new Map<string, THREE.CanvasTexture>();

/** Ficha genérica dibujada en un canvas (nombre, «Ficha», F/R). */
function tokenTexture(token: NonNullable<TableCard["token"]>): THREE.CanvasTexture {
  const key = JSON.stringify([token.name, token.power, token.toughness, token.colors]);
  const cached = tokenTextures.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 358;
  const g = canvas.getContext("2d");
  if (g) {
    const colors = token.colors.map((c) => TOKEN_FILL[c]);
    const grad = g.createLinearGradient(0, 0, 256, 358);
    if (colors.length === 0) {
      grad.addColorStop(0, "#6b6f75");
      grad.addColorStop(1, "#3d4045");
    } else {
      colors.forEach((c, i) => grad.addColorStop(colors.length === 1 ? 0 : i / (colors.length - 1), c));
      if (colors.length === 1) grad.addColorStop(1, "#1b1b1b");
    }
    g.fillStyle = "#0d0d0d";
    g.fillRect(0, 0, 256, 358);
    g.fillStyle = grad;
    g.fillRect(8, 8, 240, 342);
    g.fillStyle = "rgba(0,0,0,0.5)";
    g.fillRect(16, 16, 224, 40);
    g.fillStyle = "#fff";
    g.font = "bold 24px Georgia, serif";
    g.textBaseline = "middle";
    g.fillText(token.name.slice(0, 16), 24, 37, 208);
    g.font = "16px sans-serif";
    g.fillStyle = "rgba(255,255,255,0.85)";
    g.fillText("FICHA", 24, 190);
    if (token.power !== null && token.toughness !== null) {
      g.fillStyle = "rgba(0,0,0,0.6)";
      g.fillRect(150, 296, 92, 44);
      g.fillStyle = "#fff";
      g.font = "bold 30px Georgia, serif";
      g.textAlign = "center";
      g.fillText(`${token.power}/${token.toughness}`, 196, 319, 84);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tokenTextures.set(key, tex);
  return tex;
}

function TokenMaterial({ token }: { token: NonNullable<TableCard["token"]> }) {
  const tex = useMemo(() => tokenTexture(token), [token]);
  return <meshStandardMaterial map={tex} roughness={0.7} />;
}

function PlayCard({
  card,
  url,
  x,
  z,
  ownField,
  scale = 1,
  y = 0.05,
  onOpen,
  onTap,
  onFlip,
  onPreview,
  drag,
}: {
  card: TableCard;
  url: string | null;
  x: number;
  z: number;
  ownField: boolean;
  scale?: number;
  /** Altura sobre el tapete (las anexadas van un poco por debajo de su anfitrión). */
  y?: number;
  onOpen: () => void;
  onTap: () => void;
  /** Voltear boca arriba/abajo con la tecla F (solo cartas propias del campo). */
  onFlip?: () => void;
  onPreview: (on: boolean) => void;
  /** Si se puede arrastrar (tus cartas, con ratón) y qué pasa al soltarla. */
  drag?: CardDrag;
}) {
  const { state, me } = useRoom();
  const camera = useThree((s) => s.camera);
  const canvas = useThree((s) => s.gl.domElement);
  const controls = useThree((s) => s.controls);
  /** Mientras se arrastra (o justo tras soltar), dónde está la carta en coordenadas del tapete. */
  const dragAt = useRef<THREE.Vector3 | null>(null);
  const dragging = useRef(false);
  const dragged = useRef(false);
  const geo = cardGeometry();
  const hoverColor = SEAT_HEX[(state.players[me.id]?.seatIndex ?? 0) % SEAT_HEX.length];
  const hovered = useRef(false);
  const lift = useRef(0);
  const shadow = useRef<THREE.Mesh>(null);
  const outline = useRef<THREE.Mesh>(null);
  const held = useRef(false);
  const cancelHold = useRef<(() => void) | null>(null);
  const group = useRef<THREE.Group>(null);
  const shown = useRef(new THREE.Vector3(x, y, z));
  const rot = useRef(card.tapped ? Math.PI / 2 : 0);
  const born = useRef(0);
  const invalidate = useThree((s) => s.invalidate);
  const clear = () => {
    cancelHold.current?.();
    cancelHold.current = null;
  };
  useEffect(() => () => cancelHold.current?.(), []);

  useFrame(() => {
    const g = group.current;
    if (!g) return;
    if (born.current === 0) born.current = performance.now();
    const targetRot = card.tapped ? Math.PI / 2 : 0;
    const tx = dragAt.current?.x ?? x;
    const tz = dragAt.current?.z ?? z;
    const dx = tx - shown.current.x;
    const dz = tz - shown.current.z;
    const dr = targetRot - rot.current;
    const age = Math.min(1, (performance.now() - born.current) / 240);
    let moving = age < 1;
    if (Math.abs(dx) > 0.001 || Math.abs(dz) > 0.001) {
      const follow = dragging.current ? 0.6 : 0.34;
      shown.current.x += dx * follow;
      shown.current.z += dz * follow;
      moving = true;
    } else {
      shown.current.x = tx;
      shown.current.z = tz;
    }
    if (Math.abs(dr) > 0.012) {
      rot.current += dr * 0.34;
      moving = true;
    } else {
      rot.current = targetRot;
    }
    const targetLift = dragging.current ? HOVER_LIFT * 3 : hovered.current ? HOVER_LIFT : 0;
    const dl = targetLift - lift.current;
    if (Math.abs(dl) > 0.001) {
      lift.current += dl * 0.3;
      moving = true;
    } else {
      lift.current = targetLift;
    }
    const intro = 0.7 + 0.3 * (1 - (1 - age) ** 3);
    const up = Math.min(1, lift.current / HOVER_LIFT);
    const high = lift.current / HOVER_LIFT;
    g.position.set(shown.current.x, y + (1 - age) * 0.16 + lift.current, shown.current.z);
    g.rotation.set(0, rot.current, 0);
    g.scale.setScalar(scale * intro * (1 + up * 0.04));
    // La sombra se queda en el tapete: más grande, más corrida y más tenue cuanto más sube la carta.
    const sh = shadow.current;
    if (sh) {
      sh.position.set(0.02 + high * 0.05, -lift.current - 0.016, 0.03 + high * 0.07);
      sh.scale.setScalar(1 + high * 0.18);
      (sh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.2, 0.55 - high * 0.12);
    }
    if (outline.current) outline.current.visible = up > 0.05;
    if (moving) invalidate();
  });

  const unhover = () => {
    hovered.current = false;
    unhoverCard(card.id);
    invalidate();
  };
  const hover = () => {
    hoverCard({ id: card.id, tap: ownField ? onTap : undefined, flip: onFlip, unhover });
    hovered.current = true;
    invalidate();
  };

  useEffect(() => () => unhoverCard(card.id), [card.id]);

  /** Arrastre con ratón: empieza al moverse 6 px y termina al soltar el botón (en cualquier parte). */
  const startDrag = (down: PointerEvent) => {
    if (!drag) return;
    const parent = group.current?.parent;
    if (!parent) return;
    // La cámara no se mueve si el gesto empieza sobre una de tus cartas.
    setOrbitEnabled(controls, false);
    const toLocal = (e: PointerEvent) => {
      const world = tablePoint(e, canvas, camera);
      return world ? parent.worldToLocal(world) : null;
    };
    const move = (e: PointerEvent) => {
      if (!dragging.current) {
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6) return;
        dragging.current = true;
        dragged.current = true;
        setCursor("grabbing");
        onPreview(false);
      }
      const local = toLocal(e);
      if (!local) return;
      dragAt.current = local;
      const zone = dropZoneAt(local);
      setDropHint(zone === drag.from ? null : zone);
      invalidate();
    };
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setOrbitEnabled(controls, true);
      if (!dragging.current) return;
      dragging.current = false;
      setDropHint(null);
      setCursor("");
      const local = toLocal(e);
      const zone = local ? dropZoneAt(local) : null;
      if (zone && zone !== drag.from) {
        drag.drop(zone);
        // Se queda donde la soltaste hasta que llega el movimiento; si falla, vuelve sola.
        setTimeout(() => {
          dragAt.current = null;
          invalidate();
        }, 1500);
      } else {
        dragAt.current = null;
      }
      invalidate();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <group ref={group} position={[x, y, z]} scale={0.7} rotation={[0, card.tapped ? Math.PI / 2 : 0, 0]}>
      <mesh ref={shadow} rotation={[-Math.PI / 2, 0, 0]} position={[0.02, -0.016, 0.03]} renderOrder={-1}>
        <planeGeometry args={[0.6, 0.76]} />
        <meshBasicMaterial map={softShadowTexture()} transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <mesh ref={outline} visible={false} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.004, 0]} geometry={geo.outline}>
        <meshBasicMaterial color={hoverColor} transparent opacity={0.9} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -CARD_THICK, 0]} geometry={geo.body} material={cardEdgeMaterial()} />
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.0008, 0]}
        geometry={geo.face}
        onPointerDown={(e) => {
          e.stopPropagation();
          held.current = false;
          dragged.current = false;
          clear();
          if (e.pointerType === "mouse") {
            if (drag && e.button === 0) startDrag(e.nativeEvent);
            return;
          }
          cancelHold.current = startHold(e.nativeEvent, () => {
            held.current = true;
            onOpen();
          });
        }}
        onPointerUp={clear}
        onPointerOut={() => {
          clear();
          unhover();
          onPreview(false);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          hover();
          onPreview(true);
        }}
        onContextMenu={(e) => {
          e.stopPropagation();
          clear();
          held.current = true;
          onOpen();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (held.current || dragged.current) {
            held.current = false;
            dragged.current = false;
            return;
          }
          if (ownField) onTap();
          else onOpen();
        }}
      >
        <CardMaterial url={card.faceDown ? null : url} faceDown={card.faceDown} token={card.token} />
      </mesh>
      <CounterPips card={card} />
    </group>
  );
}

function CounterPips({ card }: { card: TableCard }) {
  const plus = card.counters?.plus ?? 0;
  const minus = card.counters?.minus ?? 0;
  const loyalty = card.counters?.loyalty ?? 0;
  if (plus + minus + loyalty === 0) return null;
  return (
    <Html position={[0, 0.04, 0.2]} center zIndexRange={[8, 0]} style={{ pointerEvents: "none" }}>
      <div className="flex gap-0.5 text-[10px] font-bold leading-none">
        {plus > 0 && <span className="rounded bg-black/80 px-1 py-0.5 text-emerald-200">+{plus}</span>}
        {minus > 0 && <span className="rounded bg-black/80 px-1 py-0.5 text-rose-200">−{minus}</span>}
        {loyalty > 0 && <span className="rounded bg-black/80 px-1 py-0.5 text-sky-200">{loyalty}</span>}
      </div>
    </Html>
  );
}

function GuideMat({ color }: { color: string }) {
  const tex = useMemo(() => zoneMatTexture(color), [color]);
  return <meshStandardMaterial map={tex} roughness={1} />;
}

function MatSurface({ url, color }: { url?: string; color: string }) {
  if (!url) return <GuideMat color={color} />;
  return (
    <Boundary fallback={<meshStandardMaterial color="#3a3c34" roughness={1} />}>
      <Suspense fallback={<meshStandardMaterial color="#3a3c34" roughness={1} />}>
        <MappedMat url={url} />
      </Suspense>
    </Boundary>
  );
}

function MappedMat({ url }: { url: string }) {
  // Siempre por el proxy: casi ningún host de imágenes permite CORS, y WebGL lo exige.
  const tex = useLoader(THREE.TextureLoader, proxiedImage(url), configureTexture);
  return <meshStandardMaterial map={tex} roughness={0.92} />;
}

/** Contadores del jugador en su tapete (solo lectura; se editan en la zona de jugadores). */
function CounterChips({ counters, onOpen }: { counters: Record<string, number>; onOpen: () => void }) {
  const entries = Object.entries(counters);
  if (entries.length === 0) return null;
  return (
    <button type="button" className="mt-0.5 flex max-w-36 flex-wrap justify-center gap-0.5" onClick={onOpen} title="Contadores">
      {entries.map(([name, value]) => (
        <span key={name} className="rounded-full bg-black/55 px-1.5 text-[10px] text-white/80">
          <span className="inline-block max-w-14 truncate align-bottom">{name}</span> <span className="text-gold-300">{value}</span>
        </span>
      ))}
    </button>
  );
}

function DeckPile({
  count,
  own,
  x,
  z,
  onDraw,
  onOpen,
}: {
  count: number;
  own: boolean;
  x: number;
  z: number;
  onDraw: () => void;
  onOpen: () => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const back = useMemo(() => cardBackTexture(), []);
  const edge = useMemo(() => new THREE.MeshStandardMaterial({ color: "#120e0a", roughness: 0.86 }), []);
  const top = useMemo(() => new THREE.MeshStandardMaterial({ map: back, roughness: 0.7 }), [back]);
  const ghost = useRef<THREE.Mesh>(null);
  const anim = useRef<number | null>(null);
  const lock = useRef(false);
  const held = useRef(false);
  const cancelHold = useRef<(() => void) | null>(null);
  const h = Math.max(0.028, Math.min(0.16, Math.max(count, 1) * 0.00115));
  const empty = count <= 0;
  const layers = empty ? 0 : Math.min(7, Math.max(2, Math.round(count / 14)));

  useFrame(() => {
    const mesh = ghost.current;
    const mat = mesh?.material;
    if (!mesh || !(mat instanceof THREE.MeshStandardMaterial) || anim.current == null) return;
    const t = Math.min(1, (performance.now() - anim.current) / 340);
    const ease = 1 - (1 - t) ** 3;
    mesh.visible = t < 1;
    mesh.position.set(0, 0.08 + ease * 0.42, ease * 0.7);
    mat.opacity = 1 - t;
    if (t < 1) invalidate();
    else anim.current = null;
  });

  const clear = () => {
    cancelHold.current?.();
    cancelHold.current = null;
  };
  useEffect(() => () => cancelHold.current?.(), []);

  const draw = () => {
    if (!own || empty || lock.current) return;
    lock.current = true;
    anim.current = performance.now();
    invalidate();
    void Promise.resolve(onDraw()).finally(() => {
      lock.current = false;
    });
  };

  if (empty) return null;

  return (
    <group position={[x, 0, z]} rotation={[0, -0.04, 0]} scale={0.78}>
      <mesh position={[0, 0.026, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.48, 0.64]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.35} depthWrite={false} />
      </mesh>
      {!empty &&
        Array.from({ length: layers }, (_, i) => (
          <mesh key={i} position={[0, 0.02 + (h / layers) * (i + 0.5), 0]} material={edge}>
            <boxGeometry args={[0.38, (h / layers) * 0.86, 0.53]} />
          </mesh>
        ))}
      {!empty && (
        <mesh position={[0, h + 0.022, 0]} rotation={[-Math.PI / 2, 0, 0]} material={top}>
          <planeGeometry args={[0.38, 0.53]} />
        </mesh>
      )}
      <mesh ref={ghost} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.38, 0.53]} />
        <meshStandardMaterial map={back} transparent opacity={0} roughness={0.7} depthWrite={false} />
      </mesh>
      <mesh
        position={[0, Math.max(0.16, h * 0.5 + 0.08), 0]}
        onPointerOver={(e) => {
          e.stopPropagation();
          if (own && !empty) document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          held.current = false;
          clear();
          if (!own || e.pointerType === "mouse") return;
          cancelHold.current = startHold(e.nativeEvent, () => {
            held.current = true;
            onOpen();
          });
        }}
        onPointerUp={clear}
        onContextMenu={(e) => {
          e.stopPropagation();
          if (!own) return;
          clear();
          held.current = true;
          onOpen();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (!own) return;
          if (held.current) {
            held.current = false;
            return;
          }
          draw();
        }}
      >
        <boxGeometry args={[0.42, Math.max(0.2, h + 0.08), 0.56]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

const DROP_BOXES: Record<DropZone, { x: number; z: number; w: number; h: number }> = {
  battlefield: zoneBox(0.03, 0.04, 0.68, 0.95),
  graveyard: ZONES.graveyard,
  exile: ZONES.exile,
  library: ZONES.library,
  command: ZONES.command,
  hand: { x: 0, z: MAT_D / 2 + 0.42, w: MAT_W * 0.8, h: 0.62 },
};

/** Ilumina, en tu tapete, la zona donde caería la carta que arrastras. */
function DropHint({ color }: { color: string }) {
  const mesh = useRef<THREE.Mesh>(null);
  const geo = useMemo(() => roundedPlane(1, 1, 0.08), []);
  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    const zone = dropHintRef.current;
    m.visible = zone !== null;
    if (!zone) return;
    const box = DROP_BOXES[zone];
    m.position.set(box.x, 0.03, box.z);
    m.scale.set(box.w, box.h, 1);
    (m.material as THREE.MeshBasicMaterial).opacity = 0.2 + Math.sin(clock.elapsedTime * 6) * 0.06;
  });
  return (
    <mesh ref={mesh} visible={false} rotation={[-Math.PI / 2, 0, 0]} geometry={geo}>
      <meshBasicMaterial color={color} transparent opacity={0.22} depthWrite={false} />
    </mesh>
  );
}

function SeatMat({
  player,
  index,
  count,
  getUrl,
  group,
  onOpenPlayers,
}: {
  player: PlayerState;
  index: number;
  count: number;
  getUrl: (card: TableCard) => string | null;
  group: (card: TableCard) => BattlefieldGroup;
  onOpenPlayers: () => void;
}) {
  const room = useRoom();
  const { state, me, nameOf } = room;
  const ui = useTableUI();
  const ops = useCardOps();
  const spot = place(index, count);
  const zones = state.zones[player.userId] ?? emptyZones();
  const own = player.userId === me.id;
  const color = SEAT_HEX[player.seatIndex % SEAT_HEX.length];
  const matGeo = matGeometry();
  const active = state.status === "playing" && isActive(state, player.userId);
  const lifeOwner =
    usesTeamLife(state) && player.teamIndex !== null
      ? ({ kind: "team", teamIndex: player.teamIndex } as const)
      : ({ kind: "player", userId: player.userId } as const);

  // Lo anexado se dibuja detrás de su anfitrión (aunque el anfitrión esté en otro tapete).
  const attachments = attachmentsByHost(state);
  const field = zones.battlefield.filter((card) => !card.attachedTo);
  const lands = field.filter((card) => group(card) === "land");
  const strips = [
    { box: ZONES.creatures, cards: field.filter((card) => group(card) === "creature") },
    { box: ZONES.artifacts, cards: field.filter((card) => group(card) === "artifact") },
    {
      box: ZONES.enchantments,
      cards: field.filter((card) => group(card) === "enchantment" || group(card) === "other"),
    },
  ];
  const landSlots = pack(lands.length, ZONES.lands, 0.42, 0.56);
  const playing = state.status === "playing";
  const topGrave = zones.graveyard.at(-1);
  const topExile = zones.exile.at(-1);

  /** Arrastre de tus cartas en tu tapete. Las fichas solo pueden irse (al cementerio o exilio dejan de existir). */
  const dragFor = (card: TableCard, from: DropZone): CardDrag | undefined => {
    if (!own || !playing) return undefined;
    return {
      from,
      drop: (zone) => {
        if (card.token) {
          if (zone === "graveyard" || zone === "exile") void ops.removeToken(card);
          return;
        }
        void ops.move(card.id, zone === "library" ? "library_top" : zone);
      },
    };
  };

  /** Cartas anexadas a `host`: asoman por arriba de él y lo siguen cuando se mueve. */
  const attachedCards = (host: TableCard, x: number, z: number, scale: number) =>
    (attachments.get(host.id) ?? []).map(({ playerId, card }, i, all) => (
      <PlayCard
        key={card.id}
        card={card}
        url={getUrl(card)}
        x={x}
        z={z - ATTACH_PEEK * scale * (all.length - i)}
        y={0.05 - 0.004 * (all.length - i)}
        scale={scale}
        ownField={playerId === me.id}
        onTap={() => void ops.tap(card)}
        onOpen={() => ui.select({ source: "table", ownerId: playerId, zone: "battlefield", card })}
        onPreview={(on) => {
          ui.setPreview(on && card.scryfallId && !card.faceDown ? { scryfallId: card.scryfallId, face: card.face } : null);
        }}
      />
    ));

  return (
    <group position={[spot.x, 0, spot.z]} rotation={[0, spot.rot, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.04, 0.003, 0.08]} geometry={matGeo.shadow} renderOrder={-2}>
        <meshBasicMaterial map={softShadowTexture()} transparent opacity={0.7} depthWrite={false} />
      </mesh>
      {/* Base del tapete: del color del asiento; brilla cuando es su turno. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]} geometry={matGeo.base}>
        <meshStandardMaterial
          color={color}
          roughness={0.55}
          metalness={0.1}
          emissive={color}
          emissiveIntensity={active ? 0.55 : 0.04}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0175, 0]} geometry={matGeo.cloth}>
        <MatSurface url={player.playmat} color={color} />
      </mesh>
      {own && <DropHint color={color} />}

      {playing && (
        <DeckPile
          count={zones.library}
          own={own}
          x={ZONES.library.x}
          z={ZONES.library.z}
          onDraw={() => void ops.draw(1)}
          onOpen={() => ui.openLibrary()}
        />
      )}

      {zones.command.map((card, i) => (
        <PlayCard
          key={card.id}
          card={card}
          url={getUrl(card)}
          x={ZONES.command.x}
          z={ZONES.command.z + i * 0.06}
          scale={0.62}
          ownField={false}
          onTap={() => void ops.tap(card)}
          onOpen={() => ui.select({ source: "table", ownerId: player.userId, zone: "command", card })}
          drag={dragFor(card, "command")}
          onPreview={(on) => {
            const id = getUrl(card) ? card.scryfallId : null;
            ui.setPreview(on && id ? { scryfallId: id, face: card.face } : null);
          }}
        />
      ))}

      {strips.flatMap(({ box, cards }) => {
        const slots = pack(cards.length, box, 0.36, 0.42);
        return cards.flatMap((card, i) => [
          <PlayCard
            key={card.id}
            card={card}
            url={getUrl(card)}
            x={slots[i]?.x ?? box.x}
            z={slots[i]?.z ?? box.z}
            scale={0.78}
            ownField={own}
            onTap={() => void ops.tap(card)}
            onFlip={own && !card.token ? () => void ops.flip(card.id, !card.faceDown) : undefined}
            onOpen={() => ui.select({ source: "table", ownerId: player.userId, zone: "battlefield", card })}
            drag={dragFor(card, "battlefield")}
            onPreview={(on) => {
              ui.setPreview(on && card.scryfallId && !card.faceDown ? { scryfallId: card.scryfallId, face: card.face } : null);
            }}
          />,
          ...attachedCards(card, slots[i]?.x ?? box.x, slots[i]?.z ?? box.z, 0.78),
        ]);
      })}

      {lands.flatMap((card, i) => [
        <PlayCard
          key={card.id}
          card={card}
          url={getUrl(card)}
          x={landSlots[i]?.x ?? ZONES.lands.x}
          z={landSlots[i]?.z ?? ZONES.lands.z}
          scale={0.86}
          ownField={own}
          onTap={() => void ops.tap(card)}
          onFlip={own && !card.token ? () => void ops.flip(card.id, !card.faceDown) : undefined}
          onOpen={() => ui.select({ source: "table", ownerId: player.userId, zone: "battlefield", card })}
          drag={dragFor(card, "battlefield")}
          onPreview={(on) => {
            ui.setPreview(on && card.scryfallId && !card.faceDown ? { scryfallId: card.scryfallId, face: card.face } : null);
          }}
        />,
        ...attachedCards(card, landSlots[i]?.x ?? ZONES.lands.x, landSlots[i]?.z ?? ZONES.lands.z, 0.86),
      ])}

      {topGrave && (
        <PlayCard
          card={topGrave}
          url={getUrl(topGrave)}
          x={ZONES.graveyard.x}
          z={ZONES.graveyard.z}
          scale={0.7}
          ownField={false}
          onTap={() => ui.openZone({ ownerId: player.userId, zone: "graveyard" })}
          onOpen={() => ui.openZone({ ownerId: player.userId, zone: "graveyard" })}
          drag={dragFor(topGrave, "graveyard")}
          onPreview={(on) => {
            ui.setPreview(on && topGrave.scryfallId && !topGrave.faceDown ? { scryfallId: topGrave.scryfallId, face: topGrave.face } : null);
          }}
        />
      )}
      {topExile && (
        <PlayCard
          card={topExile}
          url={getUrl(topExile)}
          x={ZONES.exile.x}
          z={ZONES.exile.z}
          scale={0.62}
          ownField={false}
          onTap={() => ui.openZone({ ownerId: player.userId, zone: "exile" })}
          onOpen={() => ui.openZone({ ownerId: player.userId, zone: "exile" })}
          drag={dragFor(topExile, "exile")}
          onPreview={() => {}}
        />
      )}

      <Html position={[ZONES.graveyard.x, 0.08, ZONES.graveyard.z + 0.28]} center zIndexRange={[12, 0]} style={{ pointerEvents: "auto" }}>
        <button
          type="button"
          className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white/80"
          onClick={() => ui.openZone({ ownerId: player.userId, zone: "graveyard" })}
        >
          {zones.graveyard.length}
        </button>
      </Html>
      <Html position={[ZONES.exile.x, 0.08, ZONES.exile.z + 0.22]} center zIndexRange={[12, 0]} style={{ pointerEvents: "auto" }}>
        <button
          type="button"
          className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white/70"
          onClick={() => ui.openZone({ ownerId: player.userId, zone: "exile" })}
        >
          {zones.exile.length}
        </button>
      </Html>

      <Html position={[ZONES.life.x, 0.08, ZONES.life.z]} center zIndexRange={[12, 0]} style={{ pointerEvents: "auto" }}>
        {/* <Html> monta otro árbol de React: sin re-proveer la sala, LifeCounter no la encuentra y no se ve. */}
        <RoomContext value={room}>
        <div className="flex flex-col items-center">
          <button
            type="button"
            className="flex max-w-36 items-center gap-1 text-[10px] font-medium tracking-wide text-white/70 hover:text-white"
            onClick={onOpenPlayers}
            title="Ver vida, daño de comandante y contadores"
          >
            <Avatar userId={player.userId} size="xs" />
            <span className="truncate">
              {nameOf(player.userId)}
              {own ? " · tú" : ""}
              {active ? " · turno" : ""}
            </span>
          </button>
          <LifeCounter owner={lifeOwner} size="sm" />
          <DesignationBadges userId={player.userId} className="mt-0.5" />
          {playing && !own && (
            <span
              className="mt-0.5 rounded-full bg-black/55 px-1.5 text-[10px] tabular-nums text-white/80"
              title={`${zones.hand === 1 ? "1 carta" : `${zones.hand} cartas`} en la mano`}
            >
              ✋ Mano {zones.hand}
            </span>
          )}
          {playing && (state.format === "commander" || commanderDamageTotal(player) > 0) && (
            <button
              type="button"
              onClick={onOpenPlayers}
              className={`rounded-full bg-black/55 px-1.5 text-[10px] tabular-nums ${
                commanderDamageMax(player) >= COMMANDER_LETHAL ? "text-rose-300" : "text-white/80"
              }`}
              title="Daño de comandante recibido"
            >
              ⚔ {commanderDamageTotal(player)}
            </button>
          )}
          {playing && <CounterChips counters={player.counters ?? {}} onOpen={onOpenPlayers} />}
        </div>
        </RoomContext>
      </Html>
    </group>
  );
}

/** Foco cálido sobre el centro de la mesa: el borde queda en penumbra y el centro iluminado. */
function TableLamp({ w, d }: { w: number; d: number }) {
  const target = useMemo(() => new THREE.Object3D(), []);
  const height = Math.max(w, d) * 0.95 + 3;
  return (
    <>
      <primitive object={target} position={[0, 0, 0]} />
      <spotLight
        position={[0, height, 0.6]}
        target={target}
        angle={Math.atan((Math.max(w, d) * 0.62) / height)}
        penumbra={0.85}
        decay={0}
        intensity={1.15}
        color="#ffe2b8"
      />
    </>
  );
}

function Rig({
  apiRef,
  controls,
  count,
}: {
  apiRef: { current: CamApi | null };
  controls: { current: Cam | null };
  count: number;
}) {
  const { w, d } = tableFootprint(count);
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  const topFrom = useRef<THREE.Vector3 | null>(null);
  useEffect(() => {
    apiRef.current = {
      turn(dir) {
        const c = controls.current;
        if (!c) return;
        const offset = new THREE.Vector3().subVectors(c.object.position, c.target);
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), dir * (Math.PI / 2));
        c.object.position.copy(c.target).add(offset);
        c.update();
        invalidate();
      },
      reset() {
        const c = controls.current;
        if (!c) return;
        topFrom.current = null;
        const view = seatView(count);
        c.object.position.copy(view.pos);
        c.target.copy(view.target);
        c.update();
        invalidate();
      },
      // Vista cenital (como la P de TTS): mira la mesa desde arriba; otra vez vuelve a donde estaba.
      toggleTop() {
        const c = controls.current;
        if (!c) return;
        if (topFrom.current) {
          c.object.position.copy(topFrom.current);
          topFrom.current = null;
        } else {
          topFrom.current = c.object.position.clone();
          const dist = c.object.position.distanceTo(c.target);
          c.object.position.set(c.target.x, c.target.y + dist, c.target.z + 0.01);
        }
        c.update();
        invalidate();
      },
      tv() {
        const c = controls.current;
        if (!c) return;
        topFrom.current = null;
        const cam = c.object as THREE.PerspectiveCamera;
        const view = tvView(w, d, size.width / Math.max(size.height, 1), cam.fov ?? 34);
        c.object.position.copy(view.pos);
        c.target.copy(view.target);
        c.update();
        invalidate();
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef, controls, invalidate, count, w, d, size]);
  return null;
}

function Wake() {
  const invalidate = useThree((s) => s.invalidate);
  const { state } = useRoom();
  useEffect(() => {
    invalidate();
  }, [state, invalidate]);
  return null;
}

function Fit({ count, controls }: { count: number; controls: { current: Cam | null } }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const fitted = useRef("");
  useEffect(() => {
    if (size.width < 8 || size.height < 8) return;
    const key = `${count}:${Math.round(size.width)}x${Math.round(size.height)}`;
    if (fitted.current === key) return;
    fitted.current = key;
    const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 34;
    const frame = frameCamera(Math.max(count, 1), size.width / size.height, fov);
    camera.position.copy(frame.pos);
    const cam = controls.current;
    if (cam) {
      cam.target.copy(frame.target);
      cam.update();
    }
    invalidate();
  }, [count, size.width, size.height, camera, controls, invalidate]);
  return null;
}

/** Pentágono o hexágono de madera con el paño encima; mismas capas que la mesa rectangular. */
function PolygonTable({ count, wood }: { count: number; wood: THREE.Texture }) {
  const { apothem, half } = polygonTable(count);
  // Un prisma de `count` lados con un lado (no un vértice) mirando a +z.
  const r = (a: number) => a / Math.cos(half);
  return (
    <>
      <mesh position={[0, -0.16, 0]}>
        <cylinderGeometry args={[r(apothem + 0.04), r(apothem + 0.04), 0.06, count, 1, false, half]} />
        <meshStandardMaterial color="#1a100b" roughness={0.92} />
      </mesh>
      <mesh position={[0, -0.09, 0]}>
        <cylinderGeometry args={[r(apothem), r(apothem), 0.12, count, 1, false, half]} />
        <meshStandardMaterial map={wood} roughness={0.62} metalness={0.04} />
      </mesh>
      <mesh position={[0, -0.0225, 0]}>
        <cylinderGeometry args={[r(apothem - 0.275), r(apothem - 0.275), 0.005, count, 1, false, half]} />
        <meshStandardMaterial color="#2a2c27" roughness={1} />
      </mesh>
    </>
  );
}

function Scene({
  players,
  getUrl,
  group,
  apiRef,
  tvLayer,
  onOpenPlayers,
}: {
  players: PlayerState[];
  getUrl: (card: TableCard) => string | null;
  group: (card: TableCard) => BattlefieldGroup;
  apiRef: { current: CamApi | null };
  tvLayer: TvLayer;
  onOpenPlayers: () => void;
}) {
  const controls = useRef<Cam | null>(null);
  const invalidate = useThree((s) => s.invalidate);
  const { state } = useRoom();
  const wood = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const g = canvas.getContext("2d");
    if (g) {
      g.fillStyle = "#3a2416";
      g.fillRect(0, 0, 512, 512);
      for (let x = 0; x < 512; x += 1) {
        const n = Math.sin(x * 0.17) * 0.5 + Math.sin(x * 0.05) * 0.5;
        const tone = 78 + n * 18;
        g.strokeStyle = `rgba(${tone + 30}, ${Math.round(tone * 0.55)}, ${Math.round(tone * 0.28)}, 0.55)`;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, 512);
        g.stroke();
      }
      g.strokeStyle = "rgba(20, 10, 6, 0.35)";
      for (let x = 64; x < 512; x += 128) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 2, 512);
        g.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.4, 1.4);
    return tex;
  }, []);

  const { w, d } = tableFootprint(players.length);

  return (
    <>
      <Wake />
      <Fit count={players.length} controls={controls} />
      <color attach="background" args={["#140d08"]} />
      {/* Cabaña en penumbra cálida; la mesa queda bajo una lámpara, como en TTS. */}
      <fog attach="fog" args={["#140d08", 24, 60]} />
      <hemisphereLight args={["#ffe6c4", "#2a1a0e", 0.5]} />
      <directionalLight position={[1.5, 9, 2.2]} intensity={1.2} color="#fff3df" />
      <directionalLight position={[-5, 4, -3]} intensity={0.25} color="#9aafc4" />
      <TableLamp w={w} d={d} />
      <CabinRoom w={w} d={d} cabin={state.cabin} tv={tvLayer} />
      {isPolygon(players.length) ? (
        <PolygonTable count={players.length} wood={wood} />
      ) : (
        <>
          <mesh position={[0, -0.16, 0]}>
            <boxGeometry args={[w + 0.08, 0.06, d + 0.08]} />
            <meshStandardMaterial color="#1a100b" roughness={0.92} />
          </mesh>
          <mesh position={[0, -0.09, 0]}>
            <boxGeometry args={[w, 0.12, d]} />
            <meshStandardMaterial map={wood} roughness={0.62} metalness={0.04} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
            <planeGeometry args={[w - 0.55, d - 0.55]} />
            <meshStandardMaterial color="#2a2c27" roughness={1} />
          </mesh>
        </>
      )}
      {players.map((player, index) => (
        <SeatMat
          key={player.userId}
          player={player}
          index={index}
          count={players.length}
          getUrl={getUrl}
          group={group}
          onOpenPlayers={onOpenPlayers}
        />
      ))}
      <OrbitControls
        ref={(value) => {
          controls.current = value as Cam | null;
        }}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={2}
        maxDistance={40}
        minPolarAngle={0}
        maxPolarAngle={1.15}
        target={[HOME.target.x, HOME.target.y, HOME.target.z]}
        onChange={() => invalidate()}
        mouseButtons={{
          LEFT: THREE.MOUSE.PAN,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.ROTATE,
        }}
        touches={{ ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE }}
      />
      <Rig apiRef={apiRef} controls={controls} count={players.length} />
    </>
  );
}

/**
 * Atajos de teclado de la mesa 3D, como en Tabletop Simulator: Espacio centra
 * la cámara, P alterna la vista cenital, T gira y F voltea la carta bajo el
 * cursor (solo las tuyas). No actúan mientras escribes ni con Ctrl/Cmd/Alt.
 */
function useTableKeys(apiRef: { current: CamApi | null }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, button, a, [contenteditable], [role=dialog]")) return;
      const key = e.key.toLowerCase();
      if (key === " " || key === "p") {
        // La cámara se mueve: lo que estaba bajo el cursor ya no lo está.
        hoveredCardRef.current?.unhover();
        if (key === " ") apiRef.current?.reset();
        else apiRef.current?.toggleTop();
      }
      else if (key === "t" && hoveredCardRef.current?.tap) hoveredCardRef.current.tap();
      else if (key === "f" && hoveredCardRef.current?.flip) hoveredCardRef.current.flip();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apiRef]);
}

export function TableWorld() {
  const { state, me, mine, spectator } = useRoom();
  const players = seatsFrom(state, me.id);
  const [panelOpen, setPanelOpen] = useState(true);
  // En pantallas anchas la zona de jugadores empieza abierta (TableWorld no se renderiza en el servidor).
  const [playersOpen, setPlayersOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const apiRef = useRef<CamApi | null>(null);
  const [tvLayer] = useState(() => new TvLayer());
  useTableKeys(apiRef);

  const ids = useMemo(() => {
    const list: (string | null)[] = [];
    for (const player of players) {
      const zones = state.zones[player.userId] ?? emptyZones();
      for (const card of [...zones.battlefield, ...zones.command]) {
        list.push(card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null));
      }
    }
    return list;
  }, [players, state.zones, me.id, mine.byId]);
  const getCard = useCardInfoFor(ids);

  const getUrl = (card: TableCard) => {
    const id = card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null);
    if (!id || card.faceDown) return null;
    const info = getCard(id);
    return info ? (cardImage(info, card.face)?.normal ?? null) : null;
  };

  /** Franja del campo: por la línea de tipo de Scryfall; fichas genéricas por su tipo. */
  const group = (card: TableCard): BattlefieldGroup => {
    if (card.faceDown) return "other";
    const id = card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null);
    const info = id ? getCard(id) : null;
    if (info) return cardGroup(info, card.face);
    return card.token?.kind ?? "other";
  };

  return (
    <div className="absolute inset-0 bg-[#070605]" data-table>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.25]}
        camera={{ position: [HOME.pos.x, HOME.pos.y, HOME.pos.z], fov: 34 }}
        gl={{ antialias: true, alpha: false, stencil: false, powerPreference: "high-performance" }}
        onPointerLeave={() => hoveredCardRef.current?.unhover()}
      >
        <Scene
          players={players}
          getUrl={getUrl}
          group={group}
          apiRef={apiRef}
          tvLayer={tvLayer}
          onOpenPlayers={() => setPlayersOpen(true)}
        />
      </Canvas>
      <TvScreen layer={tvLayer} />

      <TableBar
        className="pointer-events-none absolute inset-x-0 bottom-2 z-10 px-2"
        camera={{
          turnLeft: () => apiRef.current?.turn(-1),
          turnRight: () => apiRef.current?.turn(1),
          reset: () => apiRef.current?.reset(),
          tv: () => apiRef.current?.tv(),
        }}
        playersOpen={playersOpen}
        onTogglePlayers={() => setPlayersOpen((v) => !v)}
        panelOpen={panelOpen}
        onTogglePanel={() => setPanelOpen((v) => !v)}
      />

      {panelOpen && (
        <div className="absolute left-2 top-2 z-10 max-h-[min(24rem,58%)] w-[min(24rem,calc(100%-1rem))] overflow-auto">
          <CenterPanel />
        </div>
      )}

      <DiceResult />
      <RevealResult />
      <TvChip onWatch={() => apiRef.current?.tv()} />

      {playersOpen && <PlayersDock onClose={() => setPlayersOpen(false)} />}

      {players.length === 0 && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-sm text-ink-muted">{spectator ? "Todavía no hay nadie sentado." : "Siéntate para ver tu tapete."}</p>
      )}

    </div>
  );
}
