"use client";

import { Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { proxiedImage } from "@/lib/image-proxy";
import type { CabinState } from "@/lib/game/state";
import { setCabinPrefs, useCabinPrefs } from "@/lib/room/cabinPrefs";
import { youtubeEmbedUrl } from "@/lib/youtube";
import { useRoom } from "./RoomContext";
import { Boundary, configureTexture } from "./textures";

// La sala alrededor de la mesa: una cabaña de troncos con chimenea, ventana al
// bosque, una tele para videos de YouTube y marcos para fotos de la mesa. Todo
// son texturas pintadas en canvas (sin descargas) y pocas mallas, para que el
// celular siga fluido; la única luz extra es la del fuego.

const FLOOR = -0.24;
const WALL_H = 4.4;

/** Medidas de la cabaña para una mesa de `w` × `d`. */
export function cabinSize(w: number, d: number) {
  return { rw: Math.max(18, w + 8), rd: Math.max(16, d + 8) };
}

const TV_W = 3.2;
const TV_H = 1.8;
const TV_Y = 2.2;
/** Píxeles del reproductor: 960 px de ancho ocupan TV_W unidades. */
const TV_PX_W = 960;
const TV_PX_H = 540;

/** Cámara mirando la tele de frente (dentro del ángulo que permiten los controles), con la tele entera a lo ancho. */
export function tvView(w: number, d: number, aspect: number, fovDeg: number) {
  const { rd } = cabinSize(w, d);
  const target = new THREE.Vector3(0, TV_Y, -rd / 2);
  const dir = new THREE.Vector3(0, 4.1, 9).normalize();
  const halfTan = Math.tan(((fovDeg * Math.PI) / 180) / 2);
  const dist = Math.max(9.9, (TV_W / 2 + 0.6) / (halfTan * Math.max(aspect, 0.3)));
  return { pos: target.clone().addScaledVector(dir, dist), target };
}

function canvasTexture(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  if (g) paint(g);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Generador pseudoaleatorio fijo: la madera sale igual en todos los clientes y renders. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function grain(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rand: () => number, horizontal: boolean) {
  const lines = Math.round((horizontal ? h : w) / 3);
  for (let i = 0; i < lines; i++) {
    g.strokeStyle = `rgba(${rand() < 0.5 ? "40,20,8" : "255,220,170"},${0.05 + rand() * 0.08})`;
    g.lineWidth = 0.6 + rand() * 1.2;
    g.beginPath();
    if (horizontal) {
      const yy = y + rand() * h;
      g.moveTo(x, yy);
      for (let xx = x; xx <= x + w; xx += 32) g.lineTo(xx, yy + Math.sin(xx * 0.02 + i) * 1.6);
    } else {
      const xx = x + rand() * w;
      g.moveTo(xx, y);
      for (let yy = y; yy <= y + h; yy += 32) g.lineTo(xx + Math.sin(yy * 0.02 + i) * 1.6, yy);
    }
    g.stroke();
  }
}

/** Troncos horizontales: 8 por textura, sombreados como cilindros. */
function logWallTexture() {
  const tex = canvasTexture(512, 512, (g) => {
    const rand = seeded(7);
    const logH = 64;
    for (let i = 0; i < 8; i++) {
      const y = i * logH;
      const base = [148, 92, 52].map((c) => c + (rand() - 0.5) * 22);
      const grad = g.createLinearGradient(0, y, 0, y + logH);
      grad.addColorStop(0, `rgb(${base.map((c) => c * 0.55).join(",")})`);
      grad.addColorStop(0.28, `rgb(${base.map((c) => c * 1.08).join(",")})`);
      grad.addColorStop(0.62, `rgb(${base.join(",")})`);
      grad.addColorStop(1, `rgb(${base.map((c) => c * 0.42).join(",")})`);
      g.fillStyle = grad;
      g.fillRect(0, y, 512, logH);
      grain(g, 0, y + 6, 512, logH - 12, rand, true);
      // Nudos.
      for (let k = 0; k < 2; k++) {
        const kx = rand() * 512;
        const ky = y + 18 + rand() * 28;
        g.fillStyle = "rgba(60,32,14,0.55)";
        g.beginPath();
        g.ellipse(kx, ky, 5 + rand() * 4, 3 + rand() * 2, 0, 0, Math.PI * 2);
        g.fill();
      }
      // Junta entre troncos (la «chinking» clara de las cabañas).
      g.fillStyle = "rgba(214,196,160,0.55)";
      g.fillRect(0, y + logH - 3, 512, 2);
      g.fillStyle = "rgba(20,10,4,0.7)";
      g.fillRect(0, y + logH - 1, 512, 1);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Tablones del piso, a lo largo de z. */
function plankTexture(light: boolean) {
  const tex = canvasTexture(512, 512, (g) => {
    const rand = seeded(light ? 11 : 23);
    const plankW = 64;
    for (let i = 0; i < 8; i++) {
      const x = i * plankW;
      let y = -rand() * 256;
      while (y < 512) {
        const len = 180 + rand() * 220;
        const tone = (light ? 128 : 92) + (rand() - 0.5) * 30;
        g.fillStyle = `rgb(${tone},${Math.round(tone * 0.62)},${Math.round(tone * 0.36)})`;
        g.fillRect(x, y, plankW, len);
        grain(g, x + 3, y, plankW - 6, len, rand, false);
        g.fillStyle = "rgba(18,9,3,0.75)";
        g.fillRect(x, y + len - 2, plankW, 2);
        y += len;
      }
      g.fillStyle = "rgba(18,9,3,0.8)";
      g.fillRect(x + plankW - 2, 0, 2, 512);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function stoneTexture() {
  const tex = canvasTexture(256, 256, (g) => {
    const rand = seeded(5);
    g.fillStyle = "#3b3631";
    g.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 8; row++) {
      let x = row % 2 ? -18 : 0;
      while (x < 256) {
        const w = 26 + rand() * 30;
        const tone = 110 + (rand() - 0.5) * 50;
        g.fillStyle = `rgb(${tone},${tone * 0.95},${tone * 0.88})`;
        g.beginPath();
        g.ellipse(x + w / 2, row * 32 + 16, w / 2 - 2, 13, (rand() - 0.5) * 0.3, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.08)";
        g.beginPath();
        g.ellipse(x + w / 2 - 3, row * 32 + 12, w / 3, 6, 0, 0, Math.PI * 2);
        g.fill();
        x += w;
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function fireTexture() {
  return canvasTexture(128, 128, (g) => {
    const glow = g.createRadialGradient(64, 112, 4, 64, 100, 70);
    glow.addColorStop(0, "rgba(255,240,180,1)");
    glow.addColorStop(0.35, "rgba(255,150,40,0.95)");
    glow.addColorStop(0.7, "rgba(200,60,10,0.6)");
    glow.addColorStop(1, "rgba(60,10,0,0)");
    g.fillStyle = "#120804";
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = glow;
    for (const [x, h] of [
      [40, 70],
      [64, 96],
      [88, 64],
    ] as const) {
      g.beginPath();
      g.moveTo(x - 22, 124);
      g.quadraticCurveTo(x - 18, 124 - h * 0.6, x, 124 - h);
      g.quadraticCurveTo(x + 18, 124 - h * 0.6, x + 22, 124);
      g.fill();
    }
    g.fillStyle = "#3a1d0e";
    g.fillRect(18, 116, 92, 8);
  });
}

/** Ventana: bosque nevado de noche. */
function forestTexture() {
  return canvasTexture(256, 320, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 320);
    sky.addColorStop(0, "#0d1730");
    sky.addColorStop(0.7, "#2c3d63");
    sky.addColorStop(1, "#6d7fa6");
    g.fillStyle = sky;
    g.fillRect(0, 0, 256, 320);
    const rand = seeded(3);
    g.fillStyle = "rgba(255,255,255,0.8)";
    for (let i = 0; i < 40; i++) g.fillRect(rand() * 256, rand() * 170, 1.5, 1.5);
    g.fillStyle = "#f4efd8";
    g.beginPath();
    g.arc(190, 60, 18, 0, Math.PI * 2);
    g.fill();
    for (let layer = 0; layer < 2; layer++) {
      g.fillStyle = layer === 0 ? "#1a2a3c" : "#0c1622";
      for (let i = 0; i < 7; i++) {
        const x = i * 42 + (layer ? 20 : 0) + rand() * 10;
        const h = 90 + rand() * 70 + layer * 30;
        const base = 300;
        g.beginPath();
        g.moveTo(x, base - h);
        g.lineTo(x - 26, base);
        g.lineTo(x + 26, base);
        g.fill();
      }
    }
    g.fillStyle = "#dfe6f2";
    g.fillRect(0, 296, 256, 24);
  });
}

/** Lo que muestra un marco vacío: un paisaje de montaña. */
function placeholderTexture() {
  return canvasTexture(300, 220, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 220);
    sky.addColorStop(0, "#e8b67a");
    sky.addColorStop(1, "#f6e2bd");
    g.fillStyle = sky;
    g.fillRect(0, 0, 300, 220);
    g.fillStyle = "#7b6a8c";
    g.beginPath();
    g.moveTo(0, 170);
    g.lineTo(90, 60);
    g.lineTo(150, 130);
    g.lineTo(210, 50);
    g.lineTo(300, 160);
    g.lineTo(300, 220);
    g.lineTo(0, 220);
    g.fill();
    g.fillStyle = "#3f5b45";
    g.fillRect(0, 175, 300, 45);
    g.fillStyle = "rgba(60,40,20,0.65)";
    g.font = "bold 18px Georgia, serif";
    g.textAlign = "center";
    g.fillText("Tu foto aquí", 150, 205);
  });
}

function rugTexture() {
  return canvasTexture(512, 512, (g) => {
    g.fillStyle = "#6e2a22";
    g.fillRect(0, 0, 512, 512);
    const bands = ["#d9c39a", "#3b4a3a", "#d9c39a", "#8d3a2c"];
    bands.forEach((color, i) => {
      g.strokeStyle = color;
      g.lineWidth = 10;
      const m = 26 + i * 22;
      g.strokeRect(m, m, 512 - m * 2, 512 - m * 2);
    });
    g.fillStyle = "rgba(217,195,154,0.5)";
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        const x = 150 + i * 42;
        const y = 150 + j * 42;
        g.beginPath();
        g.moveTo(x, y - 12);
        g.lineTo(x + 12, y);
        g.lineTo(x, y + 12);
        g.lineTo(x - 12, y);
        g.fill();
      }
    }
  });
}

function useCabinTextures(rw: number, rd: number) {
  return useMemo(() => {
    // 8 troncos de 0.34 por textura.
    const tile = 8 * 0.34;
    const longWall = logWallTexture();
    longWall.repeat.set(rw / tile, WALL_H / tile);
    const sideWall = longWall.clone();
    sideWall.repeat.set(rd / tile, WALL_H / tile);
    sideWall.needsUpdate = true;
    const floor = plankTexture(true);
    floor.repeat.set(rw / 4, rd / 4);
    const ceiling = plankTexture(false);
    ceiling.repeat.set(rw / 5, rd / 5);
    const stone = stoneTexture();
    stone.repeat.set(1.6, 2.4);
    return {
      longWall,
      sideWall,
      floor,
      ceiling,
      stone,
      fire: fireTexture(),
      forest: forestTexture(),
      placeholder: placeholderTexture(),
      rug: rugTexture(),
    };
  }, [rw, rd]);
}

const DARK_WOOD = "#3b2414";
const MID_WOOD = "#6b4325";

export function CabinRoom({ w, d, cabin, tv }: { w: number; d: number; cabin: CabinState; tv: TvLayer }) {
  const { rw, rd } = cabinSize(w, d);
  const tex = useCabinTextures(rw, rd);
  const back = -rd / 2;
  const left = -rw / 2;
  const right = rw / 2;
  const wallY = FLOOR + WALL_H / 2;
  const fireZ = 0;
  const rugW = w + 3.2;
  const rugD = d + 3.2;

  return (
    <group>
      {/* Piso, alfombra y techo. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR, 0]}>
        <planeGeometry args={[rw, rd]} />
        <meshStandardMaterial map={tex.floor} roughness={0.8} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR + 0.005, 0]}>
        <planeGeometry args={[rugW, rugD]} />
        <meshStandardMaterial map={tex.rug} roughness={1} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, FLOOR + WALL_H, 0]}>
        <planeGeometry args={[rw, rd]} />
        <meshStandardMaterial map={tex.ceiling} roughness={0.9} />
      </mesh>

      {/* Cada pared con lo que cuelga de ella. Si la cámara sale por esa pared, se
          esconde todo (el plano ya no se ve de espaldas, pero las cajas sí). */}
      <WallSide axis="z" at={back} sign={1}>
        <mesh position={[0, wallY, back]}>
          <planeGeometry args={[rw, WALL_H]} />
          <meshStandardMaterial map={tex.longWall} roughness={0.85} />
        </mesh>
        <TopBeam position={[0, back]} size={[rw + 0.5, 0.5]} />
        <CornerPost x={left} z={back} />
        <CornerPost x={right} z={back} />
        <Television x={0} wall={back} layer={tv} />
        {/* Mueble bajo la tele. */}
        <mesh position={[0, FLOOR + 0.42, back + 0.35]}>
          <boxGeometry args={[TV_W + 0.6, 0.84, 0.6]} />
          <meshStandardMaterial color={MID_WOOD} roughness={0.75} />
        </mesh>
        {/* Faroles cálidos a los lados de la tele. */}
        {[-1, 1].map((side) => (
          <group key={side} position={[side * (TV_W / 2 + 0.55), TV_Y + 0.15, back]}>
            <mesh position={[0, 0, 0.05]}>
              <boxGeometry args={[0.1, 0.32, 0.1]} />
              <meshStandardMaterial color="#1c140d" roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.06, 0.16]}>
              <sphereGeometry args={[0.1, 12, 10]} />
              <meshBasicMaterial color="#ffd08a" toneMapped={false} />
            </mesh>
          </group>
        ))}
        <PhotoFrame url={cabin.photos[0]} placeholder={tex.placeholder} position={[-(TV_W / 2 + 2.3), TV_Y, back + 0.04]} rotationY={0} />
        <PhotoFrame url={cabin.photos[1]} placeholder={tex.placeholder} position={[TV_W / 2 + 2.3, TV_Y, back + 0.04]} rotationY={0} />
      </WallSide>

      <WallSide axis="z" at={rd / 2} sign={-1}>
        <mesh position={[0, wallY, rd / 2]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[rw, WALL_H]} />
          <meshStandardMaterial map={tex.longWall} roughness={0.85} />
        </mesh>
        <TopBeam position={[0, rd / 2]} size={[rw + 0.5, 0.5]} />
        <CornerPost x={left} z={rd / 2} />
        <CornerPost x={right} z={rd / 2} />
      </WallSide>

      {/* Chimenea de piedra en la pared izquierda, con una foto sobre la repisa. */}
      <WallSide axis="x" at={left} sign={1}>
        <mesh position={[left, wallY, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[rd, WALL_H]} />
          <meshStandardMaterial map={tex.sideWall} roughness={0.85} />
        </mesh>
        <TopBeam position={[left, 0]} size={[0.5, rd]} />
        <group position={[left + 0.4, 0, fireZ]}>
          <mesh position={[0, wallY, 0]}>
            <boxGeometry args={[0.8, WALL_H, 2.8]} />
            <meshStandardMaterial map={tex.stone} roughness={0.95} />
          </mesh>
          <mesh position={[0.41, FLOOR + 0.62, 0]} rotation={[0, Math.PI / 2, 0]}>
            <planeGeometry args={[1.5, 1.05]} />
            <meshBasicMaterial map={tex.fire} toneMapped={false} />
          </mesh>
          <mesh position={[0.62, FLOOR + 1.38, 0]}>
            <boxGeometry args={[0.46, 0.12, 2.5]} />
            <meshStandardMaterial color={DARK_WOOD} roughness={0.7} />
          </mesh>
          <mesh position={[0.55, FLOOR + 0.04, 0]}>
            <boxGeometry args={[0.5, 0.08, 2.2]} />
            <meshStandardMaterial color="#2d2925" roughness={1} />
          </mesh>
        </group>
        <PhotoFrame url={cabin.photos[2]} placeholder={tex.placeholder} position={[left + 0.84, FLOOR + 2.4, fireZ]} rotationY={Math.PI / 2} />
      </WallSide>
      {/* La luz del fuego queda fuera del grupo: esconder una luz recompila los materiales. */}
      <pointLight position={[left + 1.8, FLOOR + 0.8, fireZ]} color="#ff9a4a" intensity={2.2} distance={10} decay={1} />

      {/* Ventana al bosque en la pared derecha. */}
      <WallSide axis="x" at={right} sign={-1}>
        <mesh position={[right, wallY, 0]} rotation={[0, -Math.PI / 2, 0]}>
          <planeGeometry args={[rd, WALL_H]} />
          <meshStandardMaterial map={tex.sideWall} roughness={0.85} />
        </mesh>
        <TopBeam position={[right, 0]} size={[0.5, rd]} />
        <group position={[right - 0.03, TV_Y - 0.1, -1.2]} rotation={[0, -Math.PI / 2, 0]}>
          <mesh>
            <boxGeometry args={[2.3, 1.75, 0.06]} />
            <meshStandardMaterial color={DARK_WOOD} roughness={0.8} />
          </mesh>
          <mesh position={[0, 0, 0.035]}>
            <planeGeometry args={[2.05, 1.5]} />
            <meshBasicMaterial map={tex.forest} />
          </mesh>
          <mesh position={[0, 0, 0.05]}>
            <boxGeometry args={[0.07, 1.5, 0.03]} />
            <meshStandardMaterial color={DARK_WOOD} />
          </mesh>
          <mesh position={[0, 0, 0.05]}>
            <boxGeometry args={[2.05, 0.07, 0.03]} />
            <meshStandardMaterial color={DARK_WOOD} />
          </mesh>
          <mesh position={[0, -0.92, 0.12]}>
            <boxGeometry args={[2.45, 0.08, 0.26]} />
            <meshStandardMaterial color={MID_WOOD} />
          </mesh>
        </group>
        <PhotoFrame url={cabin.photos[3]} placeholder={tex.placeholder} position={[right - 0.04, TV_Y, 2.2]} rotationY={-Math.PI / 2} />
      </WallSide>
    </group>
  );
}

/** Lo de una pared, visible solo con la cámara del lado de adentro (`sign`: hacia dónde queda adentro). */
function WallSide({ axis, at, sign, children }: { axis: "x" | "z"; at: number; sign: 1 | -1; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    if (ref.current) ref.current.visible = (camera.position[axis] - at) * sign > 0;
  });
  return <group ref={ref}>{children}</group>;
}

function TopBeam({ position: [x, z], size: [sx, sz] }: { position: [number, number]; size: [number, number] }) {
  return (
    <mesh position={[x, FLOOR + WALL_H + 0.12, z]}>
      <boxGeometry args={[sx, 0.24, sz]} />
      <meshStandardMaterial color={DARK_WOOD} roughness={0.85} />
    </mesh>
  );
}

function CornerPost({ x, z }: { x: number; z: number }) {
  return (
    <mesh position={[x, FLOOR + WALL_H / 2, z]}>
      <cylinderGeometry args={[0.24, 0.24, WALL_H, 10]} />
      <meshStandardMaterial color={MID_WOOD} roughness={0.85} />
    </mesh>
  );
}

const FRAME_W = 1.5;
const FRAME_H = 1.1;

function PhotoFrame({
  url,
  placeholder,
  position,
  rotationY,
}: {
  url: string | null | undefined;
  placeholder: THREE.Texture;
  position: [number, number, number];
  rotationY: number;
}) {
  const fallback = <meshBasicMaterial map={placeholder} />;
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh>
        <boxGeometry args={[FRAME_W + 0.16, FRAME_H + 0.16, 0.06]} />
        <meshStandardMaterial color={DARK_WOOD} roughness={0.6} />
      </mesh>
      <mesh position={[0, 0, 0.032]}>
        <planeGeometry args={[FRAME_W, FRAME_H]} />
        {url ? (
          <Boundary key={url} fallback={fallback}>
            <Suspense fallback={fallback}>
              <PhotoMaterial url={url} />
            </Suspense>
          </Boundary>
        ) : (
          fallback
        )}
      </mesh>
    </group>
  );
}

function PhotoMaterial({ url }: { url: string }) {
  // Por el proxy, como los tapetes: WebGL exige CORS.
  const loaded = useLoader(THREE.TextureLoader, proxiedImage(url), configureTexture);
  // Copia propia para recortar como «cover» sin tocar la textura en caché.
  const tex = useMemo(() => {
    const copy = loaded.clone();
    const image = loaded.image as { width?: number; height?: number } | undefined;
    const aspect = image?.width && image.height ? image.width / image.height : FRAME_W / FRAME_H;
    const frame = FRAME_W / FRAME_H;
    if (aspect > frame) copy.repeat.set(frame / aspect, 1);
    else copy.repeat.set(1, aspect / frame);
    copy.offset.set((1 - copy.repeat.x) / 2, (1 - copy.repeat.y) / 2);
    copy.needsUpdate = true;
    return copy;
  }, [loaded]);
  useEffect(() => () => tex.dispose(), [tex]);
  return <meshBasicMaterial map={tex} toneMapped={false} />;
}

const css = (n: number) => (Math.abs(n) < 1e-10 ? 0 : n);
function matrix3d(m: THREE.Matrix4, mult: number[]) {
  return `matrix3d(${m.elements.map((e, i) => css(e * mult[i])).join(",")})`;
}
const CAMERA_FLIP = [1, -1, 1, 1, 1, -1, 1, 1, 1, -1, 1, 1, 1, -1, 1, 1];
const PX = TV_PX_W / TV_W;
const SCREEN_SCALE = [1 / PX, 1 / PX, 1 / PX, 1, -1 / PX, -1 / PX, -1 / PX, -1, 1 / PX, 1 / PX, 1 / PX, 1, 1, 1, 1, 1];

/**
 * Capa HTML del reproductor (fuera del canvas). La tele la coloca en 3D con CSS
 * en cada cuadro, con las mismas cuentas que drei <Html transform>.
 */
export class TvLayer {
  private nodes: { root: HTMLDivElement | null; camera: HTMLDivElement | null; screen: HTMLDivElement | null } = {
    root: null,
    camera: null,
    screen: null,
  };
  private toTv = new THREE.Vector3();
  private look = new THREE.Vector3();

  attach(part: "root" | "camera" | "screen", el: HTMLDivElement | null) {
    this.nodes[part] = el;
  }

  place(anchor: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }, wallZ: number) {
    const { root, camera: cam, screen } = this.nodes;
    if (!root || !cam || !screen) return;
    anchor.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    // Detrás de la pared o a espaldas de la cámara no se dibuja (CSS lo pintaría al revés).
    anchor.getWorldPosition(this.toTv).sub(camera.position);
    camera.getWorldDirection(this.look);
    const visible = camera.position.z > wallZ + 0.1 && this.toTv.dot(this.look) > 0;
    root.style.visibility = visible ? "visible" : "hidden";
    if (!visible || !(camera instanceof THREE.PerspectiveCamera)) return;
    const fov = camera.projectionMatrix.elements[5] * (size.height / 2);
    root.style.perspective = `${fov}px`;
    cam.style.transform = `translateZ(${fov}px)${matrix3d(camera.matrixWorldInverse, CAMERA_FLIP)}translate(${size.width / 2}px,${size.height / 2}px)`;
    screen.style.transform = `translate(-50%,-50%)${matrix3d(anchor.matrixWorld, SCREEN_SCALE)}`;
  }
}

/**
 * Tele en la pared del fondo. El video es un iframe de YouTube en una capa HTML
 * sobre el canvas (TvScreen) que aquí se coloca en 3D. No usa drei <Html>: su
 * raíz de React aparte dejaba el iframe vacío al volver a montarse.
 * Cada quien lo reproduce en su navegador: no se sincroniza el segundo exacto.
 */
function Television({ x, wall, layer }: { x: number; wall: number; layer: TvLayer }) {
  const anchor = useRef<THREE.Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const { state } = useRoom();
  const prefs = useCabinPrefs();
  // Al poner, quitar u ocultar el video hay que dibujar un cuadro para colocarlo.
  useEffect(() => {
    const id = requestAnimationFrame(() => invalidate());
    return () => cancelAnimationFrame(id);
  }, [state.cabin.video, prefs.hiddenSeq, invalidate]);
  useFrame(({ camera, size }) => {
    if (anchor.current) layer.place(anchor.current, camera, size, wall);
  });

  return (
    <group position={[x, TV_Y, wall + 0.06]}>
      <mesh>
        <boxGeometry args={[TV_W + 0.18, TV_H + 0.18, 0.1]} />
        <meshStandardMaterial color="#121212" roughness={0.35} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0, 0.052]}>
        <planeGeometry args={[TV_W, TV_H]} />
        <meshBasicMaterial color="#0b1a24" />
      </mesh>
      <group ref={anchor} position={[0, 0, 0.056]} />
    </group>
  );
}

/** El reproductor de la tele (va fuera del canvas; Television lo coloca). */
export function TvScreen({ layer }: { layer: TvLayer }) {
  const { state } = useRoom();
  const prefs = useCabinPrefs();
  const frame = useRef<HTMLIFrameElement>(null);
  const video = state.cabin.video;
  const showing = video !== null && prefs.hiddenSeq !== video.seq;
  // El src no cambia al silenciar (recargaría el video): solo un video nuevo lo
  // recarga, y empieza con el silencio de ese momento; después se manda la orden.
  const src = useMemo(
    () => (video ? youtubeEmbedUrl({ id: video.id, start: video.start }, prefs.muted) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [video?.id, video?.start, video?.seq],
  );
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func: prefs.muted ? "mute" : "unMute", args: [] }),
      "*",
    );
  }, [prefs.muted]);

  if (!showing || !src) return null;
  return (
    <div
      ref={(el) => layer.attach("root", el)}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ visibility: "hidden" }}
    >
      <div
        ref={(el) => layer.attach("camera", el)}
        className="absolute inset-0"
        style={{ transformStyle: "preserve-3d" }}
      >
        <div
          ref={(el) => layer.attach("screen", el)}
          className="pointer-events-auto absolute bg-black"
          style={{ width: TV_PX_W, height: TV_PX_H }}
        >
          <iframe
            key={src}
            ref={frame}
            src={src}
            title="Video de la tele de la cabaña"
            width={TV_PX_W}
            height={TV_PX_H}
            className="block border-0"
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      </div>
    </div>
  );
}

/** Controles locales de la tele (sonido, ocultar, ir a verla) mientras hay un video puesto. */
export function TvChip({ onWatch }: { onWatch: () => void }) {
  const { state } = useRoom();
  const prefs = useCabinPrefs();
  const video = state.cabin.video;
  if (!video) return null;
  const hidden = prefs.hiddenSeq === video.seq;
  const chip = "rounded-full px-2 py-0.5 hover:bg-white/10";
  return (
    <div className="pointer-events-auto absolute bottom-16 left-1/2 z-10 flex -translate-x-1/2 lg:bottom-auto lg:top-2 items-center gap-0.5 whitespace-nowrap rounded-full border border-white/10 bg-black/60 px-1.5 py-1 text-xs backdrop-blur">
      <span className="px-1" aria-hidden>
        📺
      </span>
      {!hidden && (
        <button type="button" className={chip} onClick={() => setCabinPrefs({ muted: !prefs.muted })}>
          {prefs.muted ? "🔈 Sonido" : "🔇 Silenciar"}
        </button>
      )}
      <button type="button" className={chip} onClick={onWatch}>
        Ver
      </button>
      <button type="button" className={chip} onClick={() => setCabinPrefs({ hiddenSeq: hidden ? null : video.seq })}>
        {hidden ? "Mostrar" : "Ocultar"}
      </button>
    </div>
  );
}
