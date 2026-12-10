"use client";

import { PerformanceMonitor, Sparkles } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { MANA } from "@/components/brand/Emblems";

// Escena del inicio: cinco cartas (una por color) y varios dorsos girando en
// ronda sobre una mesa de fieltro, con un d20 dorado al centro y chispas.
// Las caras son cartas reales al azar (Scryfall). Se puede pausar.

const TEX_W = 256;
const TEX_H = 358;

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function makeTexture(paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const g = canvas.getContext("2d");
  if (g) paint(g);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function faceTexture(mana: (typeof MANA)[number]) {
  return makeTexture((g) => {
    g.fillStyle = "#17110c";
    roundRect(g, 0, 0, TEX_W, TEX_H, 18);
    g.fill();
    const grad = g.createLinearGradient(0, 0, TEX_W, TEX_H);
    grad.addColorStop(0, mana.color);
    grad.addColorStop(1, mana.ring);
    g.fillStyle = grad;
    roundRect(g, 12, 12, TEX_W - 24, TEX_H - 24, 10);
    g.fill();
    // Barra de título y caja de texto.
    g.fillStyle = "rgb(0 0 0 / 0.16)";
    roundRect(g, 24, 24, TEX_W - 48, 30, 6);
    g.fill();
    roundRect(g, 24, TEX_H - 104, TEX_W - 48, 80, 6);
    g.fill();
    // Símbolo grande al centro.
    g.save();
    g.translate(TEX_W / 2 - 12 * 8, 150 - 12 * 8);
    g.scale(8, 8);
    g.strokeStyle = "#1d140c";
    g.lineWidth = 1.1;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.stroke(new Path2D(mana.glyph));
    g.restore();
  });
}

function backTexture() {
  return makeTexture((g) => {
    g.fillStyle = "#17110c";
    roundRect(g, 0, 0, TEX_W, TEX_H, 18);
    g.fill();
    g.fillStyle = "#1c2744";
    roundRect(g, 10, 10, TEX_W - 20, TEX_H - 20, 10);
    g.fill();
    g.strokeStyle = "#d7c4a2";
    g.lineWidth = 4;
    roundRect(g, 22, 22, TEX_W - 44, TEX_H - 44, 8);
    g.stroke();
    g.strokeStyle = "#c6ad7a";
    g.lineWidth = 3;
    for (const s of [1, 0.62]) {
      g.beginPath();
      g.moveTo(TEX_W / 2, TEX_H / 2 - 120 * s);
      g.lineTo(TEX_W / 2 + 72 * s, TEX_H / 2);
      g.lineTo(TEX_W / 2, TEX_H / 2 + 120 * s);
      g.lineTo(TEX_W / 2 - 72 * s, TEX_H / 2);
      g.closePath();
      g.stroke();
    }
  });
}

const CARD_W = 0.62;
const CARD_H = 0.865;
const RING = 1.75;
const SLOTS = 8;

/** Esquinas redondeadas para cualquier cara (las imágenes de Scryfall vienen en rectángulo). */
function cornerMask() {
  return makeTexture((g) => {
    g.fillStyle = "#000";
    g.fillRect(0, 0, TEX_W, TEX_H);
    g.fillStyle = "#fff";
    roundRect(g, 1, 1, TEX_W - 2, TEX_H - 2, 13);
    g.fill();
  });
}

/** Tiempo propio de la escena: se detiene cuando la animación está en pausa. */
type Clock = { current: number };

function Card(props: { front: THREE.Texture; back: THREE.Texture; mask: THREE.Texture; index: number; time: Clock }) {
  const { front, back, mask, index, time } = props;
  const ref = useRef<THREE.Group>(null);
  const base = (index / SLOTS) * Math.PI * 2;
  useFrame(() => {
    const card = ref.current;
    if (!card) return;
    const t = time.current;
    // Reparto inicial: las cartas salen del centro hacia la ronda.
    const deal = 1 - Math.pow(1 - Math.min(1, Math.max(0, (t - index * 0.08) / 1.4)), 3);
    const angle = base + t * 0.22;
    const radius = RING * deal;
    card.position.set(Math.cos(angle) * radius, 0.95 + Math.sin(t * 1.3 + index) * 0.12, Math.sin(angle) * radius);
    card.rotation.set(Math.sin(t * 0.9 + index) * 0.12, -angle + Math.PI / 2, Math.sin(t * 0.7 + index * 2) * 0.1);
    card.scale.setScalar(0.2 + 0.8 * deal);
  });
  return (
    <group ref={ref}>
      <mesh>
        <planeGeometry args={[CARD_W, CARD_H]} />
        <meshStandardMaterial map={front} alphaMap={mask} roughness={0.5} transparent alphaTest={0.5} />
      </mesh>
      <mesh rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[CARD_W, CARD_H]} />
        <meshStandardMaterial map={back} alphaMap={mask} roughness={0.55} transparent alphaTest={0.5} />
      </mesh>
    </group>
  );
}

function Die({ time }: { time: Clock }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const die = ref.current;
    if (!die) return;
    const t = time.current;
    die.rotation.set(t * 0.6, t * 0.9, 0);
    die.position.y = 0.75 + Math.sin(t * 1.6) * 0.08;
  });
  return (
    <mesh ref={ref}>
      <icosahedronGeometry args={[0.3, 0]} />
      <meshStandardMaterial color="#e4c48a" metalness={0.75} roughness={0.28} flatShading emissive="#3a2a10" />
    </mesh>
  );
}

function Table() {
  return (
    <group position={[0, -0.05, 0]}>
      <mesh>
        <cylinderGeometry args={[2.9, 2.9, 0.1, 96]} />
        <meshStandardMaterial color="#123526" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.06, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.9, 0.09, 16, 128]} />
        <meshStandardMaterial color="#5a371d" roughness={0.6} metalness={0.1} />
      </mesh>
    </group>
  );
}

/** Cámara que sigue un poco al puntero y corre la mesa a la derecha en pantallas anchas. */
function Rig({ children, time }: { children: React.ReactNode; time: Clock }) {
  const group = useRef<THREE.Group>(null);
  const { size } = useThree();
  const wide = size.width / size.height > 1.15;
  useFrame(({ camera, pointer }) => {
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, pointer.x * 0.5, 0.04);
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, 2.7 + pointer.y * 0.3, 0.04);
    camera.lookAt(0, 0.6, 0);
    if (group.current) group.current.rotation.y = time.current * 0.05;
  });
  return (
    <group position={[wide ? 1.5 : 0, wide ? 0.3 : 0.35, 0]} scale={wide ? 0.95 : 0.72}>
      <group ref={group}>{children}</group>
    </group>
  );
}

interface HeroCard {
  name: string;
  image: string;
}

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Cartas reales al azar: pide la lista al servidor, elige ocho y carga cada
 * imagen directo de Scryfall; si el navegador no puede (CORS), por el proxy
 * de la portada. Mientras tanto se ven las cartas dibujadas.
 */
function useRealCards(): (THREE.Texture | null)[] {
  const [textures, setTextures] = useState<(THREE.Texture | null)[]>([]);
  useEffect(() => {
    let alive = true;
    const loaded: THREE.Texture[] = [];
    const loader = new THREE.TextureLoader().setCrossOrigin("anonymous");
    const ready = (slot: number, texture: THREE.Texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      loaded.push(texture);
      if (!alive) return;
      setTextures((prev) => {
        const next = [...prev];
        next[slot] = texture;
        return next;
      });
    };
    fetch("/api/cards/hero")
      .then((response) => (response.ok ? response.json() : { cards: [] }))
      .then(({ cards }: { cards: HeroCard[] }) => {
        if (!alive) return;
        shuffled(cards)
          .slice(0, SLOTS)
          .forEach((card, slot) => {
            loader.load(
              card.image,
              (texture) => ready(slot, texture),
              undefined,
              () =>
                loader.load(`/api/cards/hero/image?u=${encodeURIComponent(card.image)}`, (texture) =>
                  ready(slot, texture),
                ),
            );
          });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      for (const texture of loaded) texture.dispose();
    };
  }, []);
  return textures;
}

function Scene({ paused }: { paused: boolean }) {
  const painted = useMemo(() => MANA.map(faceTexture), []);
  const back = useMemo(() => backTexture(), []);
  const mask = useMemo(() => cornerMask(), []);
  const real = useRealCards();
  // Con pausa desde el inicio, la escena se muestra ya repartida.
  const time = useRef(paused ? 4 : 0);
  useFrame((_, delta) => {
    if (!paused) time.current += Math.min(delta, 0.1);
  });
  return (
    <>
      <ambientLight intensity={0.7} />
      <pointLight position={[0, 3.2, 1.5]} intensity={28} color="#ffd9a0" />
      <pointLight position={[-3, 1.5, -2]} intensity={10} color="#6aa7ff" />
      <Rig time={time}>
        <Table />
        <Die time={time} />
        {Array.from({ length: SLOTS }, (_, i) => (
          <Card key={i} front={real[i] ?? painted[i] ?? back} back={back} mask={mask} index={i} time={time} />
        ))}
        {!paused && (
          <Sparkles count={70} scale={[6, 2.6, 6]} position={[0, 1.2, 0]} size={2.4} speed={0.35} color="#f3e0b0" />
        )}
      </Rig>
    </>
  );
}

export function HeroScene({ paused }: { paused: boolean }) {
  const [dpr, setDpr] = useState(1.5);
  return (
    <Canvas
      frameloop={paused ? "demand" : "always"}
      dpr={[1, dpr]}
      camera={{ position: [0, 2.7, 6.6], fov: 38 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      aria-hidden
    >
      {/* Si el equipo no da abasto, baja la resolución antes de que se trabe. */}
      <PerformanceMonitor onDecline={() => setDpr(1)} />
      <Scene paused={paused} />
    </Canvas>
  );
}
