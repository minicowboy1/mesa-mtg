"use client";

import { createContext, use, useCallback, useMemo, useState, type ReactNode } from "react";
import { Modal } from "@/components/Modal";
import { useCardInfo } from "@/lib/cards/store";
import { cardGroup, displayName, hasTwoFaceImages, type CardInfo } from "@/lib/cards/types";
import { useMediaQuery } from "@/lib/room/hooks";
import type { PrivateCardRef } from "@/lib/room/sync";
import type { PublicZone, TableCard } from "@/lib/game/state";
import { useRoom } from "@/components/room/RoomContext";
import { CARD_WIDTH, CardImage } from "./CardImage";
import { AttachInfo, AttachPicker } from "./AttachPicker";
import { TokenFace } from "./TableCardView";

// Estado de interfaz de la mesa (qué carta está abierta, qué zona se mira) y
// las operaciones de cartas. Todo movimiento pasa por el servidor.

export type MoveTarget =
  | "library_top"
  | "library_bottom"
  | "hand"
  | "battlefield"
  | "graveyard"
  | "exile"
  | "command"
  | "sideboard";

/** En cartas de la mesa, `ownerId` es de quién son las zonas donde está (quien la controla); el dueño va en `card.ownerId`. */
export type CardSelection =
  | { source: "table"; ownerId: string; zone: PublicZone; card: TableCard }
  | { source: "private"; zone: "hand" | "sideboard" | "library"; cardId: string; scryfallId: string };

/** `scry` = Scry de vela; `reveal` = las vio toda la mesa. */
type Peek = { cards: PrivateCardRef[]; all: boolean; scry?: boolean; reveal?: boolean };
export type SockMode = "half_up" | "half_down" | "all";
type ZoneView = { ownerId: string; zone: "graveyard" | "exile" | "command" | "sideboard" };
type Preview = { scryfallId: string; face: number };

interface TableUIValue {
  select: (selection: CardSelection) => void;
  openZone: (view: ZoneView) => void;
  openLibrary: () => void;
  /** «Scry de vela»: ver la carta de arriba de mi biblioteca sin robarla. */
  scryTop: () => Promise<void>;
  setPreview: (preview: Preview | null) => void;
}

const TableUIContext = createContext<TableUIValue | null>(null);

export function useTableUI(): TableUIValue {
  const value = use(TableUIContext);
  if (!value) throw new Error("useTableUI debe usarse dentro de TableUIProvider");
  return value;
}

function newTokenId(): string {
  return `t-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

/** Operaciones sobre mis cartas. Devuelven true si salieron bien (los errores se avisan solos). */
export function useCardOps() {
  const { roomId, sync, notify } = useRoom();

  return useMemo(() => {
    const result = (value: PrivateCardRef[] | string): PrivateCardRef[] | null => {
      if (typeof value === "string") {
        notify(value);
        return null;
      }
      return value;
    };
    const event = async (error: Promise<string | null>) => {
      const message = await error;
      if (message) notify(message);
      return message === null;
    };
    return {
      move: async (cardId: string, to: MoveTarget, faceDown = false) =>
        result(await sync.cardRpc("move_card", { p_room: roomId, p_card: cardId, p_to: to, p_face_down: faceDown })) !==
        null,
      flip: async (cardId: string, faceDown: boolean) =>
        result(await sync.cardRpc("flip_card", { p_room: roomId, p_card: cardId, p_face_down: faceDown })) !== null,
      draw: async (count: number) => result(await sync.cardRpc("draw_cards", { p_room: roomId, p_count: count })) !== null,
      shuffle: async () => result(await sync.cardRpc("shuffle_library", { p_room: roomId })) !== null,
      peek: async (count: number, candle = false) =>
        result(await sync.cardRpc("peek_library", { p_room: roomId, p_count: count, p_candle: candle })),
      /** Millear (cementerio) o exiliar las primeras `count`; con `mode`, «Voltear el calcetín». */
      mill: async (count: number, to: "graveyard" | "exile" = "graveyard", faceDown = false, mode: SockMode | null = null) =>
        result(
          await sync.cardRpc("mill_library", { p_room: roomId, p_count: count, p_to: to, p_mode: mode, p_face_down: faceDown }),
        ) !== null,
      reveal: async (count: number) => result(await sync.cardRpc("reveal_library", { p_room: roomId, p_count: count })),
      arrange: async (top: string[], bottom: string[]) =>
        result(await sync.cardRpc("arrange_library", { p_room: roomId, p_top: top, p_bottom: bottom })) !== null,
      mulligan: async (draw: number) => result(await sync.cardRpc("mulligan", { p_room: roomId, p_draw: draw })) !== null,
      reload: async () => result(await sync.cardRpc("reload_deck", { p_room: roomId })) !== null,
      tap: (card: TableCard) => event(sync.send("card.tapped", { cardId: card.id, tapped: !card.tapped })),
      untapAll: () => event(sync.send("cards.untapped_all", {})),
      transform: (card: TableCard) => event(sync.send("card.transformed", { cardId: card.id, face: card.face === 0 ? 1 : 0 })),
      duplicateToken: (card: TableCard) =>
        card.token
          ? event(
              sync.send("token.created", {
                tokens: [{ ...card.token, id: newTokenId(), scryfallId: card.scryfallId, face: card.face }],
              }),
            )
          : Promise.resolve(false),
      /**
       * Copia (Clone, Spark Double, Mirrorweave…) de una carta boca arriba del campo de
       * cualquiera: queda como ficha en mi campo, con la misma imagen y cara. La app
       * no decide si se puede ni qué copia exactamente; contadores y anexos no se copian.
       */
      copy: (card: TableCard, info: CardInfo | null | undefined) => {
        if (card.faceDown) return Promise.resolve(false);
        const spec = card.token
          ? card.token
          : info && card.scryfallId
            ? {
                name: displayName(info, card.face).slice(0, 60),
                kind: cardGroup(info, card.face),
                power: null,
                toughness: null,
                colors: [],
                notes: "",
              }
            : null;
        if (!spec) return Promise.resolve(false);
        return event(
          sync.send("token.created", {
            tokens: [{ ...spec, id: newTokenId(), scryfallId: card.scryfallId, face: card.face }],
            copyOf: card.id,
          }),
        );
      },
      removeToken: (card: TableCard) => event(sync.send("token.removed", { cardId: card.id })),
      counter: (cardId: string, kind: "plus" | "minus" | "loyalty", delta: number) =>
        event(sync.send("card.counter", { cardId, kind, delta })),
      /** Anexa (equipa, encanta…) mi carta del campo a otra del campo; `to: null` la suelta. */
      attach: (cardId: string, to: string | null) => event(sync.send("card.attached", { cardId, to })),
    };
  }, [roomId, sync, notify]);
}

export function TableUIProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<CardSelection | null>(null);
  const [zoneView, setZoneView] = useState<ZoneView | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [peek, setPeek] = useState<Peek | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const ops = useCardOps();

  const value = useMemo<TableUIValue>(
    () => ({
      select: (s) => {
        setPreview(null);
        setSelection(s);
      },
      openZone: setZoneView,
      openLibrary: () => setLibraryOpen(true),
      scryTop: async () => {
        const cards = await ops.peek(1, true);
        if (cards) setPeek({ cards, all: false, scry: true });
      },
      setPreview,
    }),
    [ops],
  );

  const closeSelection = useCallback(() => setSelection(null), []);

  return (
    <TableUIContext value={value}>
      {children}
      {zoneView && <ZoneDialog view={zoneView} onClose={() => setZoneView(null)} />}
      {libraryOpen && (
        <LibraryDialog
          onClose={() => setLibraryOpen(false)}
          onPeek={(next) => {
            setLibraryOpen(false);
            setPeek(next);
          }}
        />
      )}
      {peek && <PeekDialog peek={peek} onClose={() => setPeek(null)} />}
      {selection && (
        <CardDialog
          selection={selection}
          onClose={closeSelection}
          onMoved={(cardId) => setPeek((p) => (p ? { ...p, cards: p.cards.filter((c) => c.id !== cardId) } : p))}
        />
      )}
      {preview && <PreviewLayer preview={preview} />}
    </TableUIContext>
  );
}

// ---------------------------------------------------------------------------
// Vista ampliada al pasar el mouse (solo con puntero fino)
// ---------------------------------------------------------------------------

function PreviewLayer({ preview }: { preview: Preview }) {
  const { supabase } = useRoom();
  const fine = useMediaQuery("(hover: hover) and (pointer: fine)");
  const getCard = useCardInfo(supabase, [preview.scryfallId]);
  if (!fine) return null;
  return (
    <div className={`pointer-events-none fixed bottom-14 left-4 z-30 ${CARD_WIDTH.xl}`} aria-hidden>
      <CardImage card={getCard(preview.scryfallId)} face={preview.face} size="xl" className="shadow-2xl" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Carta abierta: imagen grande y acciones según la zona
// ---------------------------------------------------------------------------

interface Action {
  label: string;
  run: () => Promise<boolean>;
  primary?: boolean;
}

function CardDialog({
  selection,
  onClose,
  onMoved,
}: {
  selection: CardSelection;
  onClose: () => void;
  onMoved: (cardId: string) => void;
}) {
  const { me, supabase, mine, nameOf, state } = useRoom();
  const ops = useCardOps();
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);

  const own = selection.source === "private" || selection.ownerId === me.id;
  const cardId = selection.source === "private" ? selection.cardId : selection.card.id;
  const tableCard =
    selection.source === "table"
      ? (state.zones[selection.ownerId]?.[selection.zone]?.find((c) => c.id === selection.card.id) ?? selection.card)
      : null;
  // Dueño real: puede ser otro aunque esté en mi campo (la tomé de su cementerio o exilio).
  const cardOwner = tableCard?.ownerId ?? me.id;
  const seated = me.id in state.players;
  const scryfallId =
    selection.source === "private"
      ? selection.scryfallId
      : (selection.card.scryfallId ?? (cardOwner === me.id ? (mine.byId.get(cardId) ?? null) : null));
  const getCard = useCardInfo(supabase, scryfallId ? [scryfallId] : []);
  const info = scryfallId ? getCard(scryfallId) : null;
  const [face, setFace] = useState(tableCard?.face ?? 0);
  const twoFaces = info ? hasTwoFaceImages(info) : false;

  const move = (to: MoveTarget, faceDown = false) => async () => {
    const ok = await ops.move(cardId, to, faceDown);
    if (ok) onMoved(cardId);
    return ok;
  };

  const toLibrary: Action[] = [
    { label: "Arriba de la biblioteca", run: move("library_top") },
    { label: "Al fondo de la biblioteca", run: move("library_bottom") },
  ];
  let actions: Action[] = [];
  if (own) {
    switch (selection.zone) {
      case "hand":
        actions = [
          { label: "Jugar al campo", run: move("battlefield"), primary: true },
          { label: "Jugar boca abajo", run: move("battlefield", true) },
          { label: "Al cementerio", run: move("graveyard") },
          { label: "Al exilio", run: move("exile") },
          ...toLibrary,
          { label: "A la zona de mando", run: move("command") },
          { label: "Al sideboard", run: move("sideboard") },
        ];
        break;
      case "battlefield":
        if (tableCard?.token) {
          actions = [
            { label: tableCard.tapped ? "Enderezar" : "Girar", run: () => ops.tap(tableCard), primary: true },
            ...(twoFaces ? [{ label: "Transformar (otra cara)", run: () => ops.transform(tableCard) }] : []),
            { label: "Duplicar ficha", run: () => ops.duplicateToken(tableCard) },
            { label: "Quitar ficha", run: () => ops.removeToken(tableCard) },
            {
              label: "Anexar a otra carta…",
              run: async () => {
                setAttaching(true);
                return false;
              },
            },
            ...(tableCard.attachedTo ? [{ label: "Desanexar", run: () => ops.attach(tableCard.id, null) }] : []),
          ];
          break;
        }
        if (tableCard) {
          actions = [
            { label: tableCard.tapped ? "Enderezar" : "Girar", run: () => ops.tap(tableCard), primary: true },
            ...(twoFaces && !tableCard.faceDown ? [{ label: "Transformar (otra cara)", run: () => ops.transform(tableCard) }] : []),
            tableCard.faceDown
              ? { label: "Poner boca arriba", run: () => ops.flip(cardId, false) }
              : { label: "Poner boca abajo", run: () => ops.flip(cardId, true) },
          ];
        }
        if (tableCard && info && !tableCard.faceDown) {
          actions.push({ label: "Crear una copia (ficha)", run: () => ops.copy(tableCard, info) });
        }
        if (tableCard) {
          actions.push({
            label: "Anexar a otra carta…",
            run: async () => {
              setAttaching(true);
              return false;
            },
          });
          if (tableCard.attachedTo) actions.push({ label: "Desanexar", run: () => ops.attach(tableCard.id, null) });
        }
        actions.push(
          { label: "A la mano", run: move("hand") },
          { label: "Al cementerio", run: move("graveyard") },
          { label: "Al exilio", run: move("exile") },
          ...toLibrary,
          { label: "A la zona de mando", run: move("command") },
        );
        break;
      case "graveyard":
        actions = [
          { label: "Al campo", run: move("battlefield"), primary: true },
          { label: "A la mano", run: move("hand") },
          { label: "Al exilio", run: move("exile") },
          ...toLibrary,
        ];
        break;
      case "exile":
        actions = [
          { label: "Al campo", run: move("battlefield"), primary: true },
          { label: "A la mano", run: move("hand") },
          { label: "Al cementerio", run: move("graveyard") },
          ...toLibrary,
          tableCard?.faceDown
            ? { label: "Poner boca arriba", run: () => ops.flip(cardId, false) }
            : { label: "Poner boca abajo", run: () => ops.flip(cardId, true) },
        ];
        break;
      case "command":
        actions = [
          { label: "Al campo", run: move("battlefield"), primary: true },
          { label: "A la mano", run: move("hand") },
          { label: "Al cementerio", run: move("graveyard") },
          { label: "Al exilio", run: move("exile") },
        ];
        break;
      case "library":
        actions = [
          { label: "A la mano", run: move("hand"), primary: true },
          { label: "Al campo", run: move("battlefield") },
          { label: "Al cementerio", run: move("graveyard") },
          { label: "Al exilio", run: move("exile") },
          ...toLibrary,
          { label: "Al sideboard", run: move("sideboard") },
        ];
        break;
      case "sideboard":
        actions = [
          { label: "A la mano", run: move("hand"), primary: true },
          ...toLibrary,
          { label: "Al campo", run: move("battlefield") },
        ];
        break;
    }
  } else if (seated && selection.source === "table") {
    if (selection.zone === "graveyard" || selection.zone === "exile") {
      // La app no revisa si se puede: eso lo dice la carta que lo permite.
      actions = [
        { label: "Jugar a mi campo", run: move("battlefield"), primary: true },
        { label: "A mi campo boca abajo", run: move("battlefield", true) },
      ];
    } else if (selection.zone === "battlefield" && cardOwner === me.id) {
      actions = [
        { label: "Recuperar (a mi campo)", run: move("battlefield"), primary: true },
        { label: "A mi mano", run: move("hand") },
        { label: "A mi cementerio", run: move("graveyard") },
        { label: "A mi exilio", run: move("exile") },
      ];
    }
    if (selection.zone === "battlefield" && tableCard && !tableCard.faceDown && (info || tableCard.token)) {
      // Clones y efectos de copia: la copia es una ficha en mi campo; el original no se toca.
      actions.push({ label: "Copiar a mi campo", run: () => ops.copy(tableCard, info), primary: actions.length === 0 });
    }
  }

  async function run(action: Action) {
    setBusy(true);
    const ok = await action.run();
    setBusy(false);
    if (ok) onClose();
  }

  const genericToken = tableCard?.token && !tableCard.scryfallId ? tableCard.token : null;
  const hidden = !scryfallId && !genericToken;
  const title = genericToken
    ? `Ficha: ${genericToken.name}`
    : hidden
      ? "Carta boca abajo"
      : info
        ? displayName(info, face)
        : "Carta";
  const owner = selection.source === "table" && cardOwner !== me.id ? ` · de ${nameOf(cardOwner)}` : "";

  return (
    <Modal title={`${title}${owner}`} onClose={onClose} layer="top">
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <div className={`${CARD_WIDTH.xl} shrink-0`}>
          {genericToken ? (
            <TokenFace token={genericToken} />
          ) : (
            <CardImage card={hidden ? null : info} face={face} size="xl" hidden={hidden} />
          )}
          {twoFaces && (
            <button type="button" className="btn btn-ghost mt-2 w-full py-1 text-xs" onClick={() => setFace(face === 0 ? 1 : 0)}>
              Ver la otra cara
            </button>
          )}
        </div>
        <div className="flex w-full flex-col gap-2">
          {info && !hidden && (
            <p className="text-xs text-ink-muted">
              {info.typeLine}
              {info.nameEs && info.nameEs !== info.name && <span className="block">{info.name}</span>}
            </p>
          )}
          {tableCard?.faceDown && cardOwner === me.id && <p className="text-xs text-amber-200">Boca abajo: solo tú la ves.</p>}
          {own && tableCard && cardOwner !== me.id && (
            <p className="text-xs text-ink-muted">
              La controlas tú, pero es de {nameOf(cardOwner)}: si deja el campo, va a su mano, cementerio, exilio o biblioteca.
            </p>
          )}
          {!own && tableCard && selection.zone === "battlefield" && cardOwner === me.id && (
            <p className="text-xs text-ink-muted">Es tuya; ahora la controla {nameOf(selection.ownerId)}.</p>
          )}
          {!own && seated && (selection.zone === "graveyard" || selection.zone === "exile") && (
            <p className="text-xs text-ink-muted">
              Si un efecto te deja jugarla, ponla en tu campo: la controlas tú y sigue siendo de {nameOf(cardOwner)}.
            </p>
          )}
          {genericToken && (
            <p className="text-xs text-ink-muted">
              Ficha {genericToken.power !== null && genericToken.toughness !== null && `${genericToken.power}/${genericToken.toughness}`}
              {genericToken.notes && <span className="block text-ink/90">{genericToken.notes}</span>}
            </p>
          )}
          {!own && seated && tableCard && selection.zone === "battlefield" && !tableCard.faceDown && (
            <p className="text-xs text-ink-muted">
              «Copiar a mi campo» crea una ficha igual en tu campo (clones, copias). La original no cambia; contadores y anexos no se copian.
            </p>
          )}
          {tableCard?.token && own && (
            <p className="text-xs text-ink-muted">Las fichas solo existen en el campo: si dejan el campo, se quitan.</p>
          )}
          {own && tableCard && selection.zone === "battlefield" && (
            <div className="mb-1 flex flex-col gap-1">
              {(
                [
                  ["plus", "+1/+1"],
                  ["minus", "−1/−1"],
                  ["loyalty", "Lealtad"],
                ] as const
              ).map(([kind, label]) => (
                <div key={kind} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-ink-muted">{label}</span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost size-7 p-0"
                      onClick={() => void ops.counter(cardId, kind, -1)}
                    >
                      −
                    </button>
                    <span className="w-6 text-center font-semibold tabular-nums">{tableCard.counters?.[kind] ?? 0}</span>
                    <button
                      type="button"
                      className="btn btn-ghost size-7 p-0"
                      onClick={() => void ops.counter(cardId, kind, 1)}
                    >
                      +
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
          {tableCard && selection.source === "table" && selection.zone === "battlefield" && <AttachInfo card={tableCard} />}
          {attaching && tableCard ? (
            <AttachPicker
              card={tableCard}
              onCancel={() => setAttaching(false)}
              onPick={async (hostId) => {
                setBusy(true);
                const ok = await ops.attach(tableCard.id, hostId);
                setBusy(false);
                if (ok) onClose();
              }}
            />
          ) : actions.length > 0 ? (
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-1">
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  disabled={busy}
                  className={`btn ${action.primary ? "btn-primary" : "btn-ghost"} justify-start px-3 py-2 text-left`}
                  onClick={() => run(action)}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : (
            !own && <p className="text-sm text-ink-muted">Solo quien la controla puede moverla.</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Zonas: cementerio, exilio, mando, sideboard
// ---------------------------------------------------------------------------

const ZONE_TITLE: Record<ZoneView["zone"], string> = {
  graveyard: "Cementerio",
  exile: "Exilio",
  command: "Zona de mando",
  sideboard: "Sideboard",
};

function ZoneDialog({ view, onClose }: { view: ZoneView; onClose: () => void }) {
  const { state, me, mine, supabase, nameOf } = useRoom();
  const ui = useTableUI();
  const zones = state.zones[view.ownerId];
  const own = view.ownerId === me.id;
  const publicZone: PublicZone | null = view.zone === "sideboard" ? null : view.zone;

  const entries: { key: string; scryfallId: string | null; faceDown: boolean; open: () => void }[] =
    publicZone === null
      ? own
        ? mine.sideboard.map((c) => ({
            key: c.id,
            scryfallId: c.scryfallId,
            faceDown: false,
            open: () => ui.select({ source: "private", zone: "sideboard", cardId: c.id, scryfallId: c.scryfallId }),
          }))
        : []
      : [...(zones?.[publicZone] ?? [])].reverse().map((card) => ({
          key: card.id,
          scryfallId: card.scryfallId ?? (card.ownerId === me.id ? (mine.byId.get(card.id) ?? null) : null),
          faceDown: card.faceDown,
          open: () => ui.select({ source: "table", ownerId: view.ownerId, zone: publicZone, card }),
        }));
  const getCard = useCardInfo(supabase, entries.flatMap((e) => (e.scryfallId ? [e.scryfallId] : [])));

  return (
    <Modal title={`${ZONE_TITLE[view.zone]} de ${own ? "ti" : nameOf(view.ownerId)} (${entries.length})`} onClose={onClose} wide>
      {entries.length === 0 ? (
        <p className="text-sm text-ink-muted">No hay cartas.</p>
      ) : (
        <div className={`flex flex-wrap gap-2 ${CARD_WIDTH.lg}`}>
          {entries.map((entry) => (
            <button key={entry.key} type="button" onClick={entry.open} className="rounded-[4.5%] focus:outline-2 focus:outline-gold-400">
              <CardImage
                card={entry.scryfallId ? getCard(entry.scryfallId) : null}
                size="lg"
                hidden={!entry.scryfallId}
                className={entry.faceDown ? "opacity-70" : ""}
              />
            </button>
          ))}
        </div>
      )}
      {view.zone === "graveyard" || view.zone === "exile" ? (
        <p className="mt-3 text-xs text-ink-muted">La más reciente primero.</p>
      ) : null}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Biblioteca propia
// ---------------------------------------------------------------------------

function LibraryDialog({
  onClose,
  onPeek,
}: {
  onClose: () => void;
  onPeek: (peek: Peek) => void;
}) {
  const { state, me } = useRoom();
  const ops = useCardOps();
  const zones = state.zones[me.id];
  const library = zones?.library ?? 0;
  const [drawCount, setDrawCount] = useState(2);
  const [peekCount, setPeekCount] = useState(3);
  const [topCount, setTopCount] = useState(3);
  const [exileFaceDown, setExileFaceDown] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<boolean>, close = true) {
    setBusy(true);
    const ok = await action();
    setBusy(false);
    if (ok && close) onClose();
  }

  const clamp = (n: number, max = 99) => Math.max(1, Math.min(max, Number.isFinite(n) ? Math.trunc(n) : 1));
  const revealCount = Math.min(topCount, 60);
  const halfUp = Math.ceil(library / 2);
  const halfDown = Math.floor(library / 2);

  function sock(mode: SockMode, count: number, label: string) {
    if (count === 0) return;
    if (window.confirm(`Voltear el calcetín: millear ${count} ${count === 1 ? "carta" : "cartas"} (${label}). ¿Seguro?`)) {
      void run(() => ops.mill(count, "graveyard", false, mode));
    }
  }

  return (
    <Modal title={`Tu biblioteca (${library})`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-primary py-3" disabled={busy || library === 0} onClick={() => run(() => ops.draw(1))}>
            Robar 1
          </button>
          <button type="button" className="btn btn-ghost py-3" disabled={busy || library === 0} onClick={() => run(ops.shuffle)}>
            Barajar
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input
            className="field w-20 text-center"
            type="number"
            min={1}
            max={99}
            value={drawCount}
            onChange={(e) => setDrawCount(clamp(e.target.valueAsNumber))}
            aria-label="Cuántas robar"
          />
          <button type="button" className="btn btn-ghost flex-1" disabled={busy || library === 0} onClick={() => run(() => ops.draw(drawCount))}>
            Robar {drawCount}
          </button>
        </div>

        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || library === 0}
          onClick={async () => {
            setBusy(true);
            const cards = await ops.peek(1, true);
            setBusy(false);
            if (cards) onPeek({ cards, all: false, scry: true });
          }}
          title="Ver la carta de arriba sin robarla"
        >
          Scry de vela (ver la de arriba)
        </button>

        <div className="flex items-center gap-2">
          <input
            className="field w-20 text-center"
            type="number"
            min={1}
            max={99}
            value={peekCount}
            onChange={(e) => setPeekCount(clamp(e.target.valueAsNumber))}
            aria-label="Cuántas mirar"
          />
          <button
            type="button"
            className="btn btn-ghost flex-1"
            disabled={busy || library === 0}
            onClick={async () => {
              setBusy(true);
              const cards = await ops.peek(peekCount);
              setBusy(false);
              if (cards) onPeek({ cards, all: false });
            }}
          >
            Mirar las primeras {peekCount}
          </button>
        </div>

        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || library === 0}
          onClick={async () => {
            setBusy(true);
            const cards = await ops.peek(999);
            setBusy(false);
            if (cards) onPeek({ cards, all: true });
          }}
        >
          Buscar en la biblioteca (tutor)
        </button>

        <section className="flex flex-col gap-2 border-t border-white/10 pt-3" aria-label="Desde arriba de tu biblioteca">
          <div className="flex items-center gap-2">
            <h3 className="mr-auto text-sm font-semibold">Desde arriba</h3>
            <input
              className="field w-20 text-center"
              type="number"
              min={1}
              max={999}
              value={topCount}
              onChange={(e) => setTopCount(clamp(e.target.valueAsNumber, 999))}
              aria-label="Cuántas cartas desde arriba"
            />
            <span className="text-xs text-ink-muted">{topCount === 1 ? "carta" : "cartas"}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className="btn btn-ghost px-2"
              disabled={busy || library === 0}
              onClick={() => run(() => ops.mill(topCount))}
              title="Del tope de tu biblioteca al cementerio"
            >
              Millear {topCount}
            </button>
            <button
              type="button"
              className="btn btn-ghost px-2"
              disabled={busy || library === 0}
              onClick={() => run(() => ops.mill(topCount, "exile", exileFaceDown))}
              title="Del tope de tu biblioteca al exilio"
            >
              Exiliar {topCount}
            </button>
            <button
              type="button"
              className="btn btn-ghost px-2"
              disabled={busy || library === 0}
              onClick={async () => {
                setBusy(true);
                const cards = await ops.reveal(revealCount);
                setBusy(false);
                if (cards) onPeek({ cards, all: false, reveal: true });
              }}
              title="Toda la mesa las ve; después eliges si van arriba o al fondo"
            >
              Revelar {revealCount}
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-muted">
            <input type="checkbox" checked={exileFaceDown} onChange={(e) => setExileFaceDown(e.target.checked)} />
            Exiliar boca abajo (solo tú las ves)
          </label>
        </section>

        <section className="flex flex-col gap-2 border-t border-white/10 pt-3" aria-label="Voltear el calcetín">
          <h3 className="text-sm font-semibold">
            Voltear el calcetín <span className="font-normal text-ink-muted">· millear la mitad o toda</span>
          </h3>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className="btn btn-ghost flex-col px-2 py-2 text-xs"
              disabled={busy || halfUp === 0}
              onClick={() => sock("half_up", halfUp, "la mitad, redondeando hacia arriba")}
            >
              50% ↑<span className="font-normal text-ink-muted">{halfUp} cartas</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost flex-col px-2 py-2 text-xs"
              disabled={busy || halfDown === 0}
              onClick={() => sock("half_down", halfDown, "la mitad, redondeando hacia abajo")}
            >
              50% ↓<span className="font-normal text-ink-muted">{halfDown} cartas</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost flex-col px-2 py-2 text-xs"
              disabled={busy || library === 0}
              onClick={() => sock("all", library, "toda tu biblioteca")}
            >
              100%<span className="font-normal text-ink-muted">{library} cartas</span>
            </button>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => run(() => ops.mulligan(7))}
            title="Devuelve la mano, baraja y roba 7"
          >
            Mulligan (7)
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm("¿Repartir de nuevo tu mazo? Tus cartas vuelven a la biblioteca y se baraja.")) {
                void run(ops.reload);
              }
            }}
          >
            Repartir de nuevo
          </button>
        </div>
        <p className="text-xs text-ink-muted">Todo es manual: la app no aplica reglas de mulligan ni de robo.</p>
      </div>
    </Modal>
  );
}

type Place = "top" | "bottom";

function PeekDialog({ peek, onClose }: { peek: Peek; onClose: () => void }) {
  const { supabase } = useRoom();
  const ui = useTableUI();
  const ops = useCardOps();
  const getCard = useCardInfo(
    supabase,
    peek.cards.map((c) => c.scryfallId),
  );
  // Orden y lado elegidos para acomodar (las que se movan a otra zona desaparecen de peek.cards).
  const [order, setOrder] = useState(() => peek.cards.map((c) => c.id));
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const [busy, setBusy] = useState(false);
  const byId = new Map(peek.cards.map((c) => [c.id, c]));
  const cards = order.flatMap((id) => {
    const card = byId.get(id);
    return card ? [card] : [];
  });
  const arrangeable = !peek.all && cards.length > 0;
  const placeOf = (id: string): Place => places[id] ?? "top";

  function shift(index: number, by: -1 | 1) {
    const ids = cards.map((c) => c.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setOrder(ids);
  }

  async function arrange() {
    const top = cards.filter((c) => placeOf(c.id) === "top").map((c) => c.id);
    const bottom = cards.filter((c) => placeOf(c.id) === "bottom").map((c) => c.id);
    setBusy(true);
    const ok = await ops.arrange(top, bottom);
    setBusy(false);
    if (ok) onClose();
  }

  const title = peek.scry
    ? "Scry de vela: la carta de arriba"
    : peek.reveal
      ? `Revelaste ${peek.cards.length === 1 ? "la carta de arriba" : `las primeras ${peek.cards.length}`}`
      : peek.all
        ? `Buscando en tu biblioteca (${peek.cards.length})`
        : "Primeras cartas de tu biblioteca";

  return (
    <Modal title={title} onClose={onClose} wide>
      <p className="mb-3 text-sm text-ink-muted">
        {peek.all ? (
          "Solo tú las ves. Toca una para moverla; las que no muevas se quedan donde estaban (acuérdate de barajar)."
        ) : (
          <>
            {peek.reveal ? "Toda la mesa las ve. " : peek.scry ? "Solo tú la ves. " : "Solo tú las ves. "}
            Elige si cada una va arriba o al fondo y en qué orden, o tócala para mandarla a otra zona.
          </>
        )}
      </p>
      {cards.length === 0 ? (
        <p className="text-sm text-ink-muted">No quedan cartas por mover.</p>
      ) : (
        <ol className={`flex flex-wrap gap-3 ${CARD_WIDTH.lg}`}>
          {cards.map((card, i) => (
            <li key={card.id} className="flex flex-col items-center gap-1">
              <button
                type="button"
                className="rounded-[4.5%] focus:outline-2 focus:outline-gold-400"
                onClick={() => ui.select({ source: "private", zone: "library", cardId: card.id, scryfallId: card.scryfallId })}
              >
                <CardImage card={getCard(card.scryfallId)} size="lg" />
              </button>
              {arrangeable ? (
                <>
                  <div className="flex w-full overflow-hidden rounded-full bg-white/5 text-[11px]" role="group" aria-label="Dónde va">
                    {(["top", "bottom"] as const).map((place) => (
                      <button
                        key={place}
                        type="button"
                        aria-pressed={placeOf(card.id) === place}
                        onClick={() => setPlaces((p) => ({ ...p, [card.id]: place }))}
                        className={`min-h-8 flex-1 px-1 ${placeOf(card.id) === place ? "bg-gold-400 font-semibold text-wood-950" : "hover:bg-white/10"}`}
                      >
                        {place === "top" ? "Arriba" : "Fondo"}
                      </button>
                    ))}
                  </div>
                  {cards.length > 1 && (
                    <div className="flex items-center gap-1 text-[11px] text-ink-muted">
                      <button type="button" className="btn btn-ghost size-7 p-0" disabled={i === 0} onClick={() => shift(i, -1)} aria-label="Antes">
                        ←
                      </button>
                      <span className="w-6 text-center tabular-nums">{i + 1}ª</span>
                      <button
                        type="button"
                        className="btn btn-ghost size-7 p-0"
                        disabled={i === cards.length - 1}
                        onClick={() => shift(i, 1)}
                        aria-label="Después"
                      >
                        →
                      </button>
                    </div>
                  )}
                </>
              ) : (
                !peek.all && <span className="text-[11px] text-ink-muted">{i === 0 ? "arriba" : `${i + 1}ª`}</span>
              )}
            </li>
          ))}
        </ol>
      )}
      {arrangeable && cards.length > 1 && (
        <p className="mt-3 text-xs text-ink-muted">
          Arriba: la primera queda encima de todo. Fondo: la última queda hasta abajo.
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {peek.all && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              if (await ops.shuffle()) onClose();
            }}
          >
            Barajar y cerrar
          </button>
        )}
        {arrangeable && (
          <>
            {cards.length > 1 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => setPlaces(Object.fromEntries(cards.map((c) => [c.id, "bottom" as const])))}
              >
                Todas al fondo
              </button>
            )}
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void arrange()}>
              Acomodar
            </button>
          </>
        )}
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {arrangeable ? "Dejar como está" : "Listo"}
        </button>
      </div>
    </Modal>
  );
}
