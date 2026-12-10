"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { z } from "zod";
import type { ClientEventType, EventPayload, EventRow, Owner } from "@/lib/game/events";
import { applyEventRow } from "@/lib/game/reducer";
import { initialGameState, type GameState } from "@/lib/game/state";
import type { BrowserSupabase } from "@/lib/supabase/client";
import type { Database, GameEventRow, Json } from "@/lib/supabase/database.types";
import { describeError } from "./errors";

export type SyncStatus = "connecting" | "live" | "offline";

export interface RoomSnapshot {
  state: GameState;
  status: SyncStatus;
  /** Cambios de vida propios aún no confirmados, por `ownerKey`. */
  lifeOverlay: Readonly<Record<string, number>>;
}

const PAGE_SIZE = 1000;
const GAP_RETRY_MS = 400;
/** Tras un error leyendo el log, cada cuánto se reintenta. */
const CATCH_UP_RETRY_MS = 5_000;
/** Toques seguidos en +/− se agrupan en un solo evento. */
const LIFE_BATCH_MS = 650;
const MAX_LIFE_DELTA = 999;

export function ownerKey(owner: Owner): string {
  return owner.kind === "player" ? `p:${owner.userId}` : `t:${owner.teamIndex}`;
}

function toEventRow(row: GameEventRow): EventRow {
  return {
    seq: Number(row.seq),
    user_id: row.user_id,
    type: row.type,
    payload: row.payload,
    created_at: row.created_at,
  };
}

const rpcEventSchema = z.object({
  seq: z.number(),
  user_id: z.string().nullable(),
  type: z.string(),
  payload: z.unknown(),
  created_at: z.string(),
});

const cardRpcResult = z.object({
  events: z.array(rpcEventSchema),
  cards: z.array(z.object({ id: z.string(), scryfallId: z.string() })).optional(),
});

/** Carta propia en zona oculta, tal como la devuelve el servidor solo a su dueño. */
export interface PrivateCardRef {
  id: string;
  scryfallId: string;
}

type Functions = Database["public"]["Functions"];
export type CardRpc =
  | "reload_deck"
  | "draw_cards"
  | "shuffle_library"
  | "peek_library"
  | "mill_library"
  | "reveal_library"
  | "arrange_library"
  | "move_card"
  | "flip_card"
  | "mulligan";

function nonceOf(row: EventRow): string | null {
  const payload = row.payload;
  if (typeof payload !== "object" || payload === null || !("nonce" in payload)) return null;
  return typeof payload.nonce === "string" ? payload.nonce : null;
}

function randomId(): string {
  // crypto.randomUUID no existe fuera de contextos seguros (http://IP-de-la-LAN en el móvil).
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

interface QueuedLife {
  target: Owner;
  delta: number;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Mantiene el estado de una sala aplicando `game_events` en orden de seq.
 *
 * - Realtime (postgres_changes, filtrado por RLS) entrega eventos nuevos.
 * - Si llega un evento con hueco (seq > último + 1) se guarda y se piden los
 *   que faltan a Postgres. Lo mismo al (re)conectar o al volver a la pestaña.
 * - Los eventos propios se aplican apenas responde el RPC; el eco de Realtime
 *   se descarta por seq.
 * - La vida es optimista: el cambio se ve al instante (lifeOverlay) y se
 *   descuenta del overlay en el mismo render en que llega el evento real.
 */
export class RoomSync {
  private snapshot: RoomSnapshot = { state: initialGameState(), status: "connecting", lifeOverlay: {} };
  private readonly listeners = new Set<() => void>();
  private readonly pending = new Map<number, EventRow>();
  private readonly queuedLife = new Map<string, QueuedLife>();
  private readonly inflightLife = new Map<string, { key: string; delta: number }>();
  private channel: RealtimeChannel | null = null;
  private fetching = false;
  private fetchAgain = false;
  private gapTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** El canal de Realtime está suscrito (se reciben eventos en vivo). */
  private subscribed = false;
  private stopped = true;

  private onError: (message: string) => void = () => {};
  private kick: { userId: string; handler: () => void; checking: boolean } | null = null;

  constructor(
    private readonly supabase: BrowserSupabase,
    readonly roomId: string,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): RoomSnapshot => this.snapshot;

  /** Recibe mensajes de error legibles (para mostrar un aviso). */
  setErrorHandler(handler: (message: string) => void): void {
    this.onError = handler;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;

    // Tópico único por instancia: removeChannel es asíncrono y supabase-js
    // reutiliza un canal existente con el mismo tópico (Strict Mode, remounts).
    this.channel = this.supabase
      .channel(`room-events:${this.roomId}:${randomId()}`, {
        config: { postgres_changes_options: { wait: true } },
      })
      .on<GameEventRow>(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "game_events", filter: `room_id=eq.${this.roomId}` },
        (change) => this.ingest([toEventRow(change.new)]),
      )
      .subscribe((status) => {
        if (this.stopped) return;
        this.subscribed = status === "SUBSCRIBED";
        if (this.subscribed) {
          this.setStatus("live");
          void this.catchUp();
        } else {
          this.setStatus("offline");
        }
      });

    window.addEventListener("online", this.onWake);
    document.addEventListener("visibilitychange", this.onWake);
    // No esperar a Realtime para pintar la mesa.
    void this.catchUp();
  }

  stop(): void {
    for (const key of [...this.queuedLife.keys()]) this.flushLife(key);
    this.stopped = true;
    window.removeEventListener("online", this.onWake);
    document.removeEventListener("visibilitychange", this.onWake);
    if (this.gapTimer) clearTimeout(this.gapTimer);
    this.gapTimer = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.subscribed = false;
    if (this.channel) void this.supabase.removeChannel(this.channel);
    this.channel = null;
  }

  /** Envía una acción de mesa. Devuelve un mensaje de error legible o null. */
  async send<T extends ClientEventType>(type: T, payload: EventPayload<T>): Promise<string | null> {
    const row = await this.append(type, payload as Json);
    if (typeof row === "string") return row;
    this.ingest([row]);
    return null;
  }

  /**
   * Llama a una función de cartas del servidor y aplica en el acto los eventos
   * que emitió. Devuelve las cartas privadas que haya devuelto o un error legible.
   */
  async cardRpc<K extends CardRpc>(name: K, args: Functions[K]["Args"]): Promise<PrivateCardRef[] | string> {
    // TS no correlaciona `name` y `args` dentro del genérico; la firma pública sí lo hace.
    const { data, error } = await this.supabase.rpc(name, args as never);
    if (error) return describeError(error);
    const parsed = cardRpcResult.safeParse(data);
    if (!parsed.success) return "Respuesta inesperada del servidor.";
    this.ingestRows(parsed.data.events);
    return parsed.data.cards ?? [];
  }

  /** Aplica filas de eventos recibidas por otra vía (p. ej. la ruta de importar mazo). */
  ingestRows(rows: unknown[]): void {
    const parsed = z.array(rpcEventSchema).safeParse(rows);
    if (parsed.success) this.ingest(parsed.data.map((row) => ({ ...row, seq: Number(row.seq) })));
  }

  /** +/− de vida con agrupación y vista optimista. */
  adjustLife(target: Owner, delta: number): void {
    const key = ownerKey(target);
    const queued = this.queuedLife.get(key);
    if (queued) clearTimeout(queued.timer);
    const total = (queued?.delta ?? 0) + delta;
    this.queuedLife.set(key, { target, delta: total, timer: setTimeout(() => this.flushLife(key), LIFE_BATCH_MS) });
    this.bumpOverlay(key, delta);
    if (Math.abs(total) >= MAX_LIFE_DELTA) this.flushLife(key);
  }

  /** Descarta los toques de vida que aún no se enviaron (para «Deshacer»). true si había alguno. */
  discardQueuedLife(): boolean {
    let discarded = false;
    for (const [key, queued] of this.queuedLife) {
      clearTimeout(queued.timer);
      this.queuedLife.delete(key);
      this.bumpOverlay(key, -queued.delta);
      discarded = true;
    }
    return discarded;
  }

  /** Fija un valor exacto de vida (descarta toques sin enviar). */
  async setLife(target: Owner, value: number): Promise<void> {
    const key = ownerKey(target);
    const queued = this.queuedLife.get(key);
    if (queued) {
      clearTimeout(queued.timer);
      this.queuedLife.delete(key);
      this.bumpOverlay(key, -queued.delta);
    }
    const error = await this.send("life.set", { target, value });
    if (error) this.onError(error);
  }

  /**
   * Avisa cuando el anfitrión expulsa a `userId`. Tras la expulsión ya no puede
   * leer el log (solo el evento de su expulsión), así que no se espera al orden
   * de seq: se confirma con is_room_member (un evento viejo, de antes de que lo
   * dejaran volver, no cuenta).
   */
  setKickHandler(userId: string, handler: () => void): void {
    this.kick = { userId, handler, checking: false };
  }

  private watchForKick(rows: EventRow[]): void {
    const kick = this.kick;
    if (!kick || kick.checking) return;
    const hit = rows.some(
      (row) =>
        row.type === "room.kicked" &&
        typeof row.payload === "object" &&
        row.payload !== null &&
        "userId" in row.payload &&
        row.payload.userId === kick.userId,
    );
    if (!hit) return;
    kick.checking = true;
    void this.supabase.rpc("is_room_member", { p_room: this.roomId }).then(({ data, error }) => {
      kick.checking = false;
      if (!error && data === false && !this.stopped) kick.handler();
    });
  }

  /** Pide a Postgres todo lo posterior al último seq aplicado. */
  async catchUp(): Promise<void> {
    if (this.stopped) return;
    if (this.fetching) {
      this.fetchAgain = true;
      return;
    }
    this.fetching = true;
    try {
      let more = true;
      while (more && !this.stopped) {
        const { data, error } = await this.supabase
          .from("game_events")
          .select("*")
          .eq("room_id", this.roomId)
          .gt("seq", this.snapshot.state.seq)
          .order("seq", { ascending: true })
          .limit(PAGE_SIZE);
        if (error) {
          this.setStatus("offline");
          this.scheduleRetry();
          return;
        }
        this.ingest(data.map(toEventRow));
        more = data.length === PAGE_SIZE;
      }
      // Tras un fallo de red, «Reconectando…» se quita en cuanto vuelve a leer
      // (si el canal sigue suscrito no habrá otro SUBSCRIBED que lo haga).
      if (this.subscribed && !this.stopped) this.setStatus("live");
    } finally {
      this.fetching = false;
      if (this.fetchAgain) {
        this.fetchAgain = false;
        void this.catchUp();
      }
    }
  }

  private async append(type: ClientEventType, payload: Json): Promise<EventRow | string> {
    const { data, error } = await this.supabase.rpc("append_event", {
      p_room: this.roomId,
      p_type: type,
      p_payload: payload,
    });
    if (error || !data) return describeError(error);
    return toEventRow(data);
  }

  private flushLife(key: string): void {
    const queued = this.queuedLife.get(key);
    if (!queued) return;
    clearTimeout(queued.timer);
    this.queuedLife.delete(key);
    if (queued.delta === 0) return;

    const nonce = randomId();
    this.inflightLife.set(nonce, { key, delta: queued.delta });
    const payload = { target: queued.target, delta: queued.delta, nonce };
    void this.append("life.adjusted", payload).then((row) => {
      if (typeof row !== "string") {
        this.ingest([row]);
        return;
      }
      // Falló: deshacer la vista optimista.
      const inflight = this.inflightLife.get(nonce);
      if (inflight) {
        this.inflightLife.delete(nonce);
        this.bumpOverlay(inflight.key, -inflight.delta);
      }
      this.onError(row);
    });
  }

  private bumpOverlay(key: string, delta: number, emit = true): void {
    const value = (this.snapshot.lifeOverlay[key] ?? 0) + delta;
    const lifeOverlay = { ...this.snapshot.lifeOverlay };
    if (value === 0) delete lifeOverlay[key];
    else lifeOverlay[key] = value;
    this.snapshot = { ...this.snapshot, lifeOverlay };
    if (emit) this.emit();
  }

  /** Reintenta leer el log tras un error (no esperar al próximo evento o a volver a la pestaña). */
  private scheduleRetry(): void {
    if (this.retryTimer !== null || this.stopped) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.catchUp();
    }, CATCH_UP_RETRY_MS);
  }

  private onWake = (): void => {
    if (document.visibilityState === "visible") void this.catchUp();
  };

  private ingest(rows: EventRow[]): void {
    this.watchForKick(rows);
    let state = this.snapshot.state;
    for (const row of rows) {
      if (row.seq > state.seq) this.pending.set(row.seq, row);
    }
    const before = this.snapshot;
    while (this.pending.has(state.seq + 1)) {
      const row = this.pending.get(state.seq + 1)!;
      this.pending.delete(row.seq);
      state = applyEventRow(state, row);
      // El evento real ya está en el estado: retirar su parte optimista.
      const nonce = nonceOf(row);
      const inflight = nonce === null ? undefined : this.inflightLife.get(nonce);
      if (nonce !== null && inflight) {
        this.inflightLife.delete(nonce);
        this.bumpOverlay(inflight.key, -inflight.delta, false);
      }
    }
    for (const seq of this.pending.keys()) {
      if (seq <= state.seq) this.pending.delete(seq);
    }

    if (state !== before.state || this.snapshot !== before) {
      this.snapshot = { ...this.snapshot, state };
      this.emit();
    }

    if (this.pending.size > 0 && this.gapTimer === null) {
      this.gapTimer = setTimeout(() => {
        this.gapTimer = null;
        void this.catchUp();
      }, GAP_RETRY_MS);
    }
  }

  private setStatus(status: SyncStatus): void {
    if (this.snapshot.status === status) return;
    this.snapshot = { ...this.snapshot, status };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
