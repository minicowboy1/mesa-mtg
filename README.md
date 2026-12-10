# MesaMTG

A private, real-time **virtual table to play Magic: The Gathering with friends** (2 to 6 players), in the browser and on the phone. It is deliberately **not a rules engine**: like a kitchen table or Tabletop Simulator, the players move cards, track life and resolve effects themselves. The app keeps everyone in sync, hides what must stay hidden and records every action in a shared log.

*Spanish guide (full setup, every feature and how to test each phase): [README.es.md](README.es.md). The interface is in Spanish.*

## Features

- **Rooms with a 6-letter code**, seats, presence (who is online), spectators who can watch but never act, and a host who can move, kick and readmit players.
- **Formats**: Commander, Two-Headed Giant (shared team life), classic duel, a "Rey Torre" variant with host-editable reminders and a free table, with life, turn and phase tracking.
- **Real cards**: import a decklist (Arena or MTGO text, which Moxfield exports) and play with library, private hand, battlefield, graveyard, exile, command zone and sideboard. Card data and Spanish card names come from Scryfall, batched and cached for 24 hours.
- **Hidden information done right**: nobody can read a library, not even its owner; drawing, shuffling, peeking and revealing go through server functions, hands and sideboards are readable only by their owner, and the public log carries opaque ids and counts until a card becomes visible.
- **Table tools**: tokens, counters, commander damage, dice and coin flips, mill/exile/reveal from the library, arranging the top of the library, chat, custom playmat images and **undo** (up to ten in a row) for life, counters, commander damage and visible card moves, recorded as new events so the log stays append-only.
- **3D table** (React Three Fiber) on desktop and a **2D view** for phones, switchable at any time without reloading.

## How it works

```mermaid
flowchart LR
    P["Player action"] -->|"append_event (RPC)"| L[("game_events<br/>append-only log, seq per room")]
    S["Server functions<br/>draw, shuffle, reveal, move hidden cards"] --> L
    S --- H[("room_cards<br/>hidden card positions")]
    L -->|"Supabase Realtime"| C1["Client 1"]
    L -->|"Supabase Realtime"| C2["Client 2…6"]
    C1 --> R1["pure reducer → table state"]
    C2 --> R2["pure reducer → table state"]
```

- **The log is the source of truth.** Every action is a row in `game_events` with an increasing `seq` per room. Each client applies the events in order with a pure, unit-tested reducer; if it sees a gap it asks for the missing events, and on reconnect it catches up from its last `seq`. Life, turn and phase are not columns: they are derived from the log.
- **Nobody writes tables directly.** Everything goes through `security definer` functions (`create_room`, `join_room`, `append_event`…) that pin `user_id = auth.uid()`, so the author of an event cannot be forged, and that assign `seq` while locking the room.
- **Row-level security**: only members of a room read the room, its seats and its log; Realtime respects the same policies, and presence uses a private channel authorized by policies on `realtime.messages`.
- **Table permissions live in the reducer**: you can change your own life (or your team's in Two-Headed Giant), the host can change anyone's, and a disallowed event is a no-op on every client.
- **Safe image proxy** for custom playmats: requires a session, accepts only https, blocks private and internal IP ranges and non-image responses, and stores nothing.

## Tech stack

**Next.js 16** (App Router, React 19, strict TypeScript, Tailwind CSS 4), **Supabase** (Postgres, Auth, Realtime, row-level security and SQL functions), **React Three Fiber / Three.js**, **Zod**, **Vitest** (reducer, cards, decklist parser, Scryfall client, URL and network guards). Deployed on Railway.

## Getting started

Requires Node.js 20.9+ and a Supabase project.

1. Apply the SQL files in `supabase/migrations/` in order (SQL editor, or `npx supabase db push`). They create the tables, policies, functions and the Realtime publication.
2. In Supabase Auth, set the Site URL and add `/auth/confirm` to the redirect URLs.
3. Copy `.env.example` to `.env.local` and fill in the Supabase URL, the public anon key and the server-only service role key.

```bash
npm install
npm run dev          # http://localhost:3000; use a second browser or a private window as another player
npm run typecheck && npm run lint && npm test
```

`npx supabase start` runs the whole backend locally with Docker; the Spanish guide covers it, plus deployment to Railway.

```
src/app/              routes: /, /login, /auth/*, /room/[code], /decks and the API routes
src/components/room/  table (3D and 2D), zones, hand, library, life, lobby, turn, log, chat
src/lib/game/         formats, events (Zod), reducer, card logic and selectors: pure and tested
src/lib/room/         synchronization, presence and errors
src/lib/decks/        decklist parser and resolution against Scryfall
supabase/migrations/  schema, row-level security, functions and Realtime policies
```

## My role

I designed and built MesaMTG with Claude Code so my friends and I can play from different cities: I defined what the table should and should not do, decided the data and security model, play-tested every phase with real games and decided every change.

## Credits

Card data and images via [Scryfall](https://scryfall.com); images are linked, never copied. Magic: The Gathering and its cards are © Wizards of the Coast. MesaMTG is unofficial Fan Content permitted under the Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast.
