# MesaMTG

*English: [README.md](README.md).*

Mesa virtual privada para jugar Magic: The Gathering con amigos (2 a 6 personas).
**No es un motor de reglas**: la app no decide si una jugada es legal. Ustedes mueven,
cuentan vida y resuelven las cartas, como en la mesa de la casa o en Tabletop Simulator.

> Estado: **Fase 2**. Además de lo de la Fase 1 (salas, asientos, presencia, vida, turno, log),
> cada jugador importa su mazo pegando la lista (export de Moxfield, Arena o MTGO) y juega con cartas: biblioteca,
> mano privada, campo, cementerio, exilio, zona de mando y sideboard.

## Arquitectura en corto

- **Next.js 16** (App Router, TypeScript estricto, Tailwind 4) desplegado en **Railway**.
- **Supabase**: Auth (correo y contraseña), Postgres y Realtime.
- **El log manda.** Cada acción es una fila en `game_events` (`seq` creciente por sala). Cada
  cliente aplica los eventos en orden con un reducer puro (`src/lib/game/reducer.ts`). Si ve un
  hueco en los `seq` pide lo que falta; al reconectar o volver a la pestaña pide desde el último `seq`.
- **Nadie escribe tablas directo.** Todo pasa por funciones `security definer`
  (`create_room`, `join_room`, `append_event`…). Esas funciones fijan `user_id = auth.uid()`,
  así que el autor de un evento no se puede falsificar, y asignan el `seq` bloqueando la sala.
- **RLS:** solo los miembros de una sala (filas en `seats`) leen la sala, sus asientos y su log.
  Realtime `postgres_changes` respeta esa política. La presencia usa un canal **privado** `room:<id>`
  autorizado por políticas en `realtime.messages`.
- **Permisos de mesa en el reducer:** cada quien toca su vida, la de su equipo en 2HG, o cualquiera
  si es anfitrión. Un evento no permitido no hace nada, igual en todos los clientes.
- **Cartas ocultas fuera del log.** `room_cards` es la verdad del servidor sobre dónde está cada
  carta. La biblioteca no la lee nadie, ni su dueño: robar, barajar y mirar van por RPC. La mano y
  el sideboard solo los lee su dueño (RLS). El log público lleva ids opacos y conteos; la carta se
  revela recién cuando queda a la vista (campo, cementerio, exilio, mando).
- **Scryfall solo desde el servidor** (`/api/decks/import`). Se consulta con
  `POST /cards/collection` en lotes de 75 con pausa entre pedidos, y queda en caché 24 h en
  `scryfall_cache`. Las imágenes se enlazan directo a Scryfall (`image_uris`); no se copian.

### Esquema

| Tabla            | Para qué                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| `profiles`       | `display_name` de cada usuario (lo crea un trigger al registrarse)                                 |
| `rooms`          | `code` de 6 caracteres, `host_id`, `format`, `settings` (vida inicial), `rules_note`, `status`, `last_seq` |
| `seats`          | Membresía: `room_id`, `user_id`, `seat_index` (0–5), `team_index` (2HG)                            |
| `game_events`    | Log append-only y fuente de sincronización: `seq`, `user_id`, `type`, `payload`                    |
| `decks`          | Fase 2. Un mazo por jugador y sala: nombre, formato, origen y `cards` (`scryfall_id`, cantidad, zona de origen) |
| `room_cards`     | Fase 2. Cada carta en mesa: dueño, `scryfall_id`, zona, orden, boca abajo. RLS: solo el dueño y nunca la biblioteca |
| `room_messages`  | Chat de la sala (fuera del log de mesa). Lo leen y escriben sentados y espectadores |
| `scryfall_cache` | Fase 2. Datos de carta normalizados (nombres en español, URLs de imagen); la escribe el servidor  |

Vida, turno y fase **no son columnas**: salen del log, así hay una sola fuente de verdad.
En la Fase 4 se guarda un snapshot cada N eventos para no rebobinar todo al entrar.
La migración completa está en `supabase/migrations/`.

### Eventos

| Tipo                                                                                                 | Lo genera                   |
| ---------------------------------------------------------------------------------------------------- | --------------------------- |
| `room.created`, `room.configured`, `room.host_changed`, `seat.joined`, `seat.left`, `seat.moved`, `game.started` | Funciones del servidor      |
| `deck.loaded`, `cards.drawn`, `cards.milled`, `library.shuffled`, `library.peeked`, `library.revealed`, `library.arranged`, `card.moved`, `card.flipped`, `mulligan.taken` | Funciones de cartas (solo conteos o cartas ya visibles) |
| `life.adjusted`, `life.set`, `turn.passed`, `turn.set`, `phase.set`, `card.tapped`, `cards.untapped_all`, `card.transformed`, `token.created`, `token.removed`, `playmat.set` | Jugadores vía `append_event` |

## Configurar Supabase

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. **Base de datos:** en *SQL Editor* ejecuta, en orden y cada una en un query nuevo, el
   **contenido** (no la ruta) de:
   1. `supabase/migrations/20261009120000_fase1_salas.sql`
   2. `supabase/migrations/20261010120000_fase2_cartas.sql`
   3. `supabase/migrations/20261010180000_mazos_cuenta.sql`
   4. `supabase/migrations/20261010220000_contadores_tapete.sql`
   5. `supabase/migrations/20261011120000_fichas_tapete.sql`
   6. `supabase/migrations/20261012120000_acciones_jugador.sql`
   7. `supabase/migrations/20261012180000_espectadores.sql`
   8. `supabase/migrations/20261013120000_biblioteca_chat.sql`
   9. `supabase/migrations/20261014120000_cartas_ajenas.sql`
   10. `supabase/migrations/20261015120000_expulsar.sql`
   11. `supabase/migrations/20261021120000_rendimiento.sql`
   12. `supabase/migrations/20261026120000_endurecer.sql`

   Si aparece «Acción no permitida» (tapete, fichas, contadores…), falta la 6. Desde ahí el
   servidor ya no usa una lista de acciones permitidas: bloquea solo las que debe emitir él
   (sentarse, configurar, repartir, robar, mover cartas ocultas), así que las funciones nuevas
   de jugador no necesitan más migraciones. La 7 agrega el modo espectador. La 8 agrega millear,
   exiliar, revelar y acomodar la biblioteca, el nombre «Scry de vela» en el log y el chat.
   La 9 permite poner en tu campo cartas del cementerio o el exilio de otro jugador (las
   controlas tú, siguen siendo de su dueño). La 10 deja al anfitrión expulsar y readmitir
   jugadores o espectadores. La 11 agrega índices. La 12 cierra huecos de información oculta
   (nadie toma una carta boca abajo de un exilio ajeno; barajar renueva los ids de la
   biblioteca), saca al expulsado de todos lados y agrega índices que faltaban; se puede correr
   más de una vez.

   Si aparece el aviso *"creates a table without enabling Row Level Security"*, elige
   **Run without RLS**: es un falso positivo (confunde variables `v_…` con tablas) y todas las tablas
   ya activan RLS en el script. También puedes usar la CLI: `npx supabase link --project-ref <ref>`
   y luego `npx supabase db push`.
3. **Auth → URL Configuration**
   - *Site URL*: la URL pública de la app (p. ej. `https://tu-app.up.railway.app`).
   - *Redirect URLs*: `https://TU-DOMINIO/auth/confirm` y `http://localhost:3000/auth/confirm`.
4. **Auth → Providers → Email**: la app solo usa correo y contraseña. Lo más simple para un grupo
   de amigos es desactivar *Confirm email*, así la cuenta queda lista al crearla. Si lo dejas activo,
   el correo de *Confirm signup* lleva a `/auth/confirm` (por eso esa Redirect URL sigue haciendo falta).
5. **Correos:** el SMTP incluido en Supabase manda muy pocos correos por hora. Si mantienes
   *Confirm email* activo, configura SMTP propio (Resend, Brevo… en *Auth → SMTP Settings*).
6. **Realtime:** la migración ya agrega `game_events` a la publicación `supabase_realtime` y crea las
   políticas del canal privado. No hace falta tocar nada más.

## Variables de entorno

Copia `.env.example` a `.env.local`:

| Variable                        | Dónde                  | Notas                                                                 |
| ------------------------------- | ---------------------- | --------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | cliente y servidor     | *Project Settings → API*                                              |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | cliente y servidor     | Key `anon` o `publishable`. Es pública; lo que protege los datos es RLS |
| `SUPABASE_SERVICE_ROLE_KEY`     | **solo servidor**      | Fase 2: escribe la caché de Scryfall. Key `service_role` o `secret`. Nunca con prefijo `NEXT_PUBLIC_` |
| `NEXT_PUBLIC_SITE_URL`          | servidor (opcional)    | URL pública para redirecciones. Si falta, se deduce de `x-forwarded-*` |

Las variables `NEXT_PUBLIC_*` se incrustan **al compilar**, así que tienen que existir también
durante el build.

## Desarrollo local

```bash
npm install
cp .env.example .env.local   # y completa los valores
npm run dev                  # http://localhost:3000
```

Para probar con varios jugadores, abre una ventana normal y otra de incógnito (o un segundo
navegador) con usuarios distintos.

Comprobaciones:

```bash
npm run typecheck   # tipos (genera los tipos de rutas de Next)
npm run lint
npm test            # reducer, cartas, parsers de mazos y cliente de Scryfall
npm run build
```

### Supabase local (opcional, con Docker)

`supabase/config.toml` ya viene listo: Site URL `http://localhost:3000` y redirect a
`/auth/confirm`.

```bash
npx supabase start   # aplica supabase/migrations/ y levanta Auth, Realtime, REST y Mailpit
```

Pon en `.env.local` la `API_URL` y la `ANON_KEY` que imprime. Los correos de login llegan a
Mailpit (http://127.0.0.1:54324). En local las cuentas con contraseña no requieren confirmación.

## Deploy en Railway

1. *New Project → Deploy from GitHub repo* y elige este repo. Railway detecta Next.js y usa
   `npm run build` y `npm start`. `next start` escucha en `$PORT` solo.
2. En *Variables* agrega `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `NEXT_PUBLIC_SITE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. Railway las pasa también al build.
3. *Settings → Networking → Generate Domain*. Con esa URL:
   - pon `NEXT_PUBLIC_SITE_URL` (y redeploy),
   - en Supabase, *Site URL* y *Redirect URLs* (`https://TU-DOMINIO/auth/confirm`).
4. Node 20.9 o más nuevo (`engines` en `package.json`).

## Importar mazos

- **Pegar lista:** acepta formato Arena (`1 Sol Ring (C21) 263`, con secciones
  Commander/Deck/Sideboard) y MTGO (`4 Lightning Bolt`; sideboard tras una línea en blanco o con
  `SB:`). Desde Moxfield: *Export → Copy for MTGA*. Sin secciones, la primera carta va a la zona
  de mando.
- **Reparto:** al importar se arma la biblioteca con el main, barajada. El sideboard queda aparte
  y comandante y compañero van a la zona de mando. Si el formato del mazo no coincide con el de la
  mesa, solo se avisa: el comandante va igual a la zona de mando. Al empezar o reiniciar la
  partida se reparte de nuevo y se baraja, y la mano queda vacía hasta que robes.
- **Nombres en español:** se buscan impresiones `lang:es` en Scryfall por `oracleid`, en lotes. Si
  no hay, queda el nombre en inglés. La imagen es la de la impresión elegida en el mazo.

## Fichas, campo, Scry de vela y tapete

- **Fichas:** en tu zona, **+ Ficha**. Puede ser **genérica** (nombre, tipo, fuerza/resistencia,
  colores, notas; con atajos como Soldado, Zombi, Tesoro, Comida o Pista) o **de Scryfall**
  (búsqueda en inglés: `soldier`, `treasure`…). Se pueden crear hasta 20 de una vez. Viven solo en
  el campo y en el log: se giran como cualquier carta, y desde su menú se duplican o se quitan.
- **Campo por tipo:** franjas de criaturas, artefactos, encantamientos y otros (planeswalkers,
  batallas, boca abajo) y tierras, según la línea de tipo de Scryfall de la cara visible. Una criatura artefacto va
  con las criaturas y un artefacto tierra con las tierras. Solo ordena la vista.
- **Scry de vela:** en la barra de tu mano o en *Biblioteca*. Te muestra solo a ti la carta de
  arriba sin robarla (los demás ven «miró la primera carta de su biblioteca»). Si quieres, desde
  ahí la mandas al fondo o a otra zona.
- **Tapete:** botón **Tapete**. Pega el link de una imagen (https, hasta 10 MB) y todos la verán en
  tu tapete. Los links para compartir de Google Drive (archivo público), Dropbox e Imgur se
  convierten solos en links directos. La mesa 3D dibuja las imágenes con WebGL, que exige CORS, y
  casi ningún host lo permite. Por eso el tapete se carga por `/api/image`, un proxy propio que
  exige sesión, solo acepta https, bloquea IPs internas y respuestas que no sean imagen, y no
  guarda copias.
- **Imágenes de cartas:** primero directo a Scryfall (sin `Referer`); si el navegador las rechaza,
  se reintenta por el mismo proxy.
- **Cambiar de mazo entre partidas:** en *Reiniciar…* el anfitrión puede cambiar su mazo o tocar
  **Volver al lobby**, para que cada quien elija o importe otro antes de empezar de nuevo.
- **Espectadores:** al abrir el link de la sala, **Solo mirar la partida** entra sin asiento (aunque
  la sala esté llena). Ven la mesa, vidas, cementerios, exilio y log en vivo, pero nunca manos ni
  bibliotecas, y el servidor les rechaza cualquier acción (todas las funciones de juego exigen
  asiento). **Sentarme** (arriba) toma un asiento libre; en el lobby, **Solo mirar** deja tu asiento
  y te quedas viendo. Los jugadores ven cuántos espectadores hay junto a «conectados».

## Daño de comandante, contadores, dados y deshacer

No necesitan migración: son eventos de cliente nuevos y `append_event` solo bloquea los del servidor.

- **Jugadores** (abajo a la derecha, o tocando un nombre en la mesa): por jugador, vida con
  −5/−3/−1/+1/+5, **contadores** con nombre libre y **daño de comandante** recibido, con total y
  desglose por oponente. El daño lo anotan el atacante, quien lo recibe o el anfitrión; no resta vida
  ni declara perdedores: a 21 de un mismo comandante solo se resalta en rojo.
- **Contadores:** **+ Contador** con nombre libre o sugerencias (Veneno, Energía, Experiencia…).
  Los edita su dueño o el anfitrión; en 0 desaparecen. En el tapete 3D se ven como chips.
- **Dados:** **🎲 Dados** → moneda, d6, d10, d20, de 1 a 4 dados. La tirada sale en grande unos
  segundos para todos y queda en el log («tiró 2d6: 3 + 5 = 8»). También en el lobby.
- **Deshacer** (o Ctrl+Z): revierte tu última acción de vida, daño de comandante, contador o
  movimiento de carta visible, con un evento nuevo `action.undone` (el log sigue siendo
  append-only: «Ana deshizo el cambio de vida (vida 33 → 40)»). Se pueden deshacer hasta 10 seguidas.
- **Invitar:** código grande, **Copiar link**, WhatsApp y mensaje para Discord. Al crear la sala
  aparece de inmediato en el lobby; en partida, botón **Invitar**.
- **Guía:** la primera vez que te sientas en una sala aparece una guía de 3 pasos; **?** la reabre.

## Biblioteca y chat

- **Biblioteca** (botón *Biblioteca* o mantener el mazo): con un número X, **Millear X**
  (al cementerio), **Exiliar X** (boca arriba o boca abajo) y **Revelar X** (hasta 60).
  Todo sale de arriba y lo hace el servidor (`mill_library`, `reveal_library`).
- **Voltear el calcetín:** millea el 50 % de tu biblioteca redondeando hacia arriba, hacia
  abajo, o el 100 %. Pide confirmación y el log lo dice así.
- **Revelar:** toda la mesa ve las cartas en grande y en el log. Tú eliges si cada una va
  **Arriba** o al **Fondo** y en qué orden (`arrange_library`); el log solo dice cuántas fueron a
  cada lado. Lo mismo sirve después de *Mirar las primeras N* y del Scry de vela.
- **Scry de vela** aparece con ese nombre en el log.
- **Chat:** botón *Chat* (💬 en el celular) con aviso de mensajes nuevos. Escriben los jugadores
  y los espectadores; los mensajes van en `room_messages`, no en el log de mesa.
- **Vista 3D:** cada tapete rival muestra cuántas cartas tiene en la mano.

## Vista 2D y celular

- **2D | 3D** (arriba): la 2D pinta el mismo estado como zonas por jugador, sin Three.js. Sin
  preferencia guardada, 2D en pantallas de menos de 768 px y 3D en escritorio; la elección se
  guarda en `localStorage` (`mesamtg-view-mode`). Cambiar no recarga ni toca el log.
- **Zona 2D:** vida con −5/−3/−1/+1/+5 siempre a la vista, contadores, daño de comandante, pilas
  (biblioteca, mano, cementerio, exilio), mando y el campo por tipo. Tocar una carta tuya la gira;
  mantener abre sus acciones. Rivales arriba, tu zona abajo junto a tu mano.
- **Celular:** la barra deja Jugadores, Dados, Mazo, Deshacer y **Más ⋯** (el resto). Jugadores y
  Log se abren como hojas inferiores que se pueden minimizar; la invitación del lobby se minimiza
  a una barra después de copiar el link.

## Cómo probar la Fase 2

1. Aplica la migración 2 y agrega `SUPABASE_SERVICE_ROLE_KEY` en Railway.
2. En el lobby, en **Tu mazo**, pega la lista de tu mazo (en Moxfield: *Export → Copy for MTGA*) y toca
   **Importar mazo**. Verás «Listo: …» con las cartas en biblioteca, sideboard y mando.
3. Otro jugador hace lo mismo. El anfitrión toca **Empezar partida**.
4. Abajo aparece **Tu mano (0)**. Toca **Robar** o **Biblioteca → Robar N**. El otro jugador ve
   «Ana robó 7 cartas» y el conteo de tu mano, nunca las cartas.
5. Toca una carta de tu mano → **Jugar al campo**. El otro la ve aparecer y el log dice «Ana jugó …».
6. En tu campo, un toque gira o endereza la carta. Mantenla presionada, o haz clic derecho, para
   moverla al cementerio, exilio, mano, biblioteca o zona de mando, ponerla boca abajo o
   transformarla. Pasa el mouse sobre una carta para verla grande.
7. **Biblioteca** → *Mirar las primeras N*, *Buscar*, *Barajar*, *Mulligan* y *Repartir de nuevo*.
   Lo que miras solo lo ves tú; los demás ven «miró las primeras 3 cartas».
8. Cementerio, exilio y sideboard se abren tocando su contador.

## Cómo probar la Fase 1

1. Entra con tu correo y contraseña (o crea la cuenta ahí mismo). En la portada, cambia tu nombre visible.
2. **Crear sala**, elige *Commander* y abre el link `/room/ABC123` en otra ventana con otro usuario.
   Toca **Sentarme a la mesa**.
3. En el lobby, prueba ↑/↓ para cambiar asientos: el anfitrión puede mover a cualquiera; cada quien a sí mismo.
   Revisa el aviso de cantidad de jugadores (avisa, no bloquea).
4. El anfitrión toca **Empezar partida**. Las vidas arrancan en 40.
5. Toca −1 varias veces rápido: se ve al instante, viaja como un solo evento y el log muestra
   `Luis: vida 40 → 36 (−4)`. Toca el número para escribir un valor exacto. No puedes tocar la vida
   de otro salvo que seas anfitrión.
6. **Pasar turno** rota en orden de asiento. Un doble clic no salta a nadie. *Mostrar fase* activa la
   etiqueta de fases, que cualquiera avanza.
7. Cambia a **Two-Headed Giant** desde *Reiniciar partida o cambiar formato* con 4 jugadores: aparece
   una sola vida de 30 por equipo, que editan sus dos miembros, y el turno pasa por equipo.
8. **Rey Torre** muestra el panel de recordatorios (texto editable por el anfitrión, no se aplica).
9. Cierra una pestaña: su punto verde se apaga. Corta la red y vuelve: el encabezado pasa por
   *Reconectando…* y la mesa se pone al día sola.
10. **Salir**: si se va el anfitrión, el siguiente asiento pasa a ser anfitrión.

## Estructura

```
src/
  app/                 rutas (/, /login, /auth/*, /room/[code], /api/decks/import)
  components/room/     mesa, zonas por jugador, mano, mazo, vida, lobby, turno, log
  components/cards/    imagen de carta, carta en mesa, diálogos de carta/zona/biblioteca
  lib/game/            formatos, eventos (zod), reducer, cartas y selectores (puros, con tests)
  lib/decks/           parser de listas Arena/MTGO y resolución contra Scryfall
  lib/cards/           cliente de Scryfall, caché 24 h (servidor) y datos de carta (navegador)
  lib/room/            sincronización (RoomSync), presencia, mano privada, errores
  lib/supabase/        clientes browser/servidor/admin y tipos del esquema
  proxy.ts             refresco de sesión de Supabase (antes "middleware")
supabase/migrations/   esquema SQL, RLS, funciones y políticas de Realtime
```

## Fases

- [x] **Fase 1:** repo, auth, crear/unirse a sala, presencia, asientos, vida individual o de equipo, pasar turno, log.
- [x] **Fase 2:** mazo desde lista pegada, Scryfall `/cards/collection` (lotes de 75, caché 24 h),
      zonas (biblioteca y mano ocultas fuera del log público), robar, jugar, girar, mover, barajar, mirar N, comandante.
- [ ] **Fase 3:** ~~contadores~~, ~~fichas~~, ~~dados~~, ~~daño de comandante~~, ~~veneno~~, ~~deshacer~~, corona de Rey Torre, recordatorios de formato.
- [ ] **Fase 4:** pulido móvil, reconexión, snapshots, README de Railway ampliado.

## Créditos y política de contenido

Datos e imágenes de cartas vía [Scryfall](https://scryfall.com). Las imágenes se enlazan directo
(`image_uris`), nunca se copian a nuestro storage ni se recortan. Cartas © Wizards of the Coast.
MesaMTG es contenido de fans no oficial, permitido por la Política de Contenido de Fans. No está
aprobado ni avalado por Wizards ni afiliado a Wizards of the Coast.

## Mi papel

Diseñé y construí MesaMTG con Claude Code para jugar con mis amigos a distancia: definí qué debía hacer la mesa y qué no (no es un motor de reglas), decidí el modelo de datos y de seguridad, probé cada fase con partidas reales y decidí cada cambio.
