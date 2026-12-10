-- MesaMTG · Fase 2: mazos, cartas en mesa y zonas ocultas.
--
-- Principios:
--   * room_cards es la verdad del servidor sobre dónde está cada carta.
--   * La biblioteca no la lee nadie (ni su dueño): robar, barajar y mirar van por
--     funciones security definer. La mano y el sideboard solo los lee su dueño.
--   * El log público (game_events) solo lleva ids opacos y conteos para zonas
--     ocultas; la identidad (scryfall_id) viaja cuando la carta queda a la vista.
--   * Cada quien mueve solo sus cartas. No se valida maná, objetivos ni legalidad.

-- ---------------------------------------------------------------------------
-- Caché de Scryfall (la escribe el servidor con la service role key)
-- ---------------------------------------------------------------------------

create table public.scryfall_cache (
  id uuid primary key,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table public.scryfall_cache enable row level security;

create policy "datos de cartas visibles para usuarios autenticados"
  on public.scryfall_cache for select to authenticated
  using (true);

revoke all on public.scryfall_cache from anon;
revoke insert, update, delete, truncate on public.scryfall_cache from authenticated;
grant select on public.scryfall_cache to authenticated;

-- ---------------------------------------------------------------------------
-- Mazos (uno por jugador y sala) y cartas en mesa
-- ---------------------------------------------------------------------------

create table public.decks (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  format text not null default '' check (char_length(format) <= 40),
  source text not null check (source in ('moxfield', 'list')),
  source_ref text not null default '' check (char_length(source_ref) <= 200),
  -- [{"id": scryfall uuid, "qty": n, "board": "main|sideboard|commander|companion"}]
  cards jsonb not null check (jsonb_typeof(cards) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table public.room_cards (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  scryfall_id uuid not null,
  origin text not null check (origin in ('main', 'sideboard', 'commander', 'companion')),
  zone text not null check (zone in ('library', 'hand', 'battlefield', 'graveyard', 'exile', 'command', 'sideboard')),
  -- Orden dentro de la zona; en la biblioteca, menor = más arriba.
  position double precision not null default 0,
  face_down boolean not null default false
);

create index room_cards_owner_zone_idx on public.room_cards (room_id, owner_id, zone, position);

alter table public.decks enable row level security;
alter table public.room_cards enable row level security;

create policy "cada quien lee su mazo"
  on public.decks for select to authenticated
  using (user_id = (select auth.uid()));

-- Sin acceso a la biblioteca: su orden no lo conoce nadie.
create policy "cada quien lee sus cartas fuera de la biblioteca"
  on public.room_cards for select to authenticated
  using (owner_id = (select auth.uid()) and zone <> 'library');

revoke all on public.decks, public.room_cards from anon;
revoke insert, update, delete, truncate on public.decks, public.room_cards from authenticated;
grant select on public.decks, public.room_cards to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers internos
-- ---------------------------------------------------------------------------

create function private.now_position()
returns double precision
language sql
volatile
set search_path = ''
as $$
  select extract(epoch from clock_timestamp())::double precision;
$$;

-- Resumen público de las cartas de un jugador: conteos ocultos + zona de mando.
create function private.card_summary(p_room uuid, p_user uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'userId', p_user,
    'deckName', (select d.name from public.decks d where d.room_id = p_room and d.user_id = p_user),
    'library', (select count(*) from public.room_cards c
                where c.room_id = p_room and c.owner_id = p_user and c.zone = 'library'),
    'sideboard', (select count(*) from public.room_cards c
                  where c.room_id = p_room and c.owner_id = p_user and c.zone = 'sideboard'),
    'command', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'scryfallId', c.scryfall_id) order by c.position)
      from public.room_cards c
      where c.room_id = p_room and c.owner_id = p_user and c.zone = 'command'
    ), '[]'::jsonb)
  );
$$;

-- Vuelve a armar las cartas de un jugador desde su mazo: main a la biblioteca
-- (barajada), comandante y compañero a la zona de mando, sideboard aparte.
-- Ids nuevos en cada reparto, así no se arrastra información de la partida anterior.
create function private.deal_cards(p_room uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.room_cards where room_id = p_room and owner_id = p_user;

  insert into public.room_cards (room_id, owner_id, scryfall_id, origin, zone, position)
  select p_room, p_user, (entry ->> 'id')::uuid, entry ->> 'board',
         case entry ->> 'board'
           when 'main' then 'library'
           when 'sideboard' then 'sideboard'
           else 'command'
         end,
         case when entry ->> 'board' = 'main' then random() else ordinality + n / 1000.0 end
  from public.decks d,
       jsonb_array_elements(d.cards) with ordinality as e(entry, ordinality),
       generate_series(1, (entry ->> 'qty')::int) as n
  where d.room_id = p_room and d.user_id = p_user;

  return private.card_summary(p_room, p_user);
end;
$$;

create function private.validate_deck_cards(p_cards jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_total int := 0;
begin
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) = 0 then
    raise exception 'invalid_deck' using errcode = '22023';
  end if;
  if jsonb_array_length(p_cards) > 400 then
    raise exception 'deck_too_large' using errcode = '54000';
  end if;
  for v_entry in select value from jsonb_array_elements(p_cards) loop
    if jsonb_typeof(v_entry) <> 'object'
       or coalesce(v_entry ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_entry -> 'qty') <> 'number'
       or (v_entry ->> 'qty')::numeric <> trunc((v_entry ->> 'qty')::numeric)
       or (v_entry ->> 'qty')::int not between 1 and 250
       or coalesce(v_entry ->> 'board', '') not in ('main', 'sideboard', 'commander', 'companion') then
      raise exception 'invalid_deck' using errcode = '22023';
    end if;
    v_total := v_total + (v_entry ->> 'qty')::int;
  end loop;
  if v_total > 600 then
    raise exception 'deck_too_large' using errcode = '54000';
  end if;
end;
$$;

create function private.lock_own_card(p_room uuid, p_card uuid, p_uid uuid)
returns public.room_cards
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_card public.room_cards;
begin
  select * into v_card from public.room_cards where id = p_card and room_id = p_room for update;
  if not found then
    raise exception 'card_not_found' using errcode = 'P0002';
  end if;
  if v_card.owner_id <> p_uid then
    raise exception 'not_card_owner' using errcode = '42501';
  end if;
  return v_card;
end;
$$;

create function private.is_public_zone(p_zone text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_zone in ('battlefield', 'graveyard', 'exile', 'command');
$$;

revoke all on all functions in schema private from public, anon, authenticated;
-- Necesaria para las políticas de Realtime (Fase 1).
grant execute on function private.can_use_room_topic(text) to authenticated;

-- ---------------------------------------------------------------------------
-- API: mazo
-- ---------------------------------------------------------------------------

-- Guarda el mazo del jugador (lo llama la ruta /api/decks/import con la sesión
-- del usuario) y reparte sus cartas. Devuelve {events: [...]} para aplicarlos ya.
create function public.save_deck(
  p_room uuid,
  p_name text,
  p_format text,
  p_source text,
  p_source_ref text,
  p_cards jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_summary jsonb;
  v_event public.game_events;
begin
  perform private.lock_room_for_member(p_room, v_uid);
  perform private.validate_deck_cards(p_cards);

  insert into public.decks (room_id, user_id, name, format, source, source_ref, cards, updated_at)
  values (
    p_room, v_uid,
    left(coalesce(nullif(btrim(p_name), ''), 'Mazo sin nombre'), 120),
    left(coalesce(p_format, ''), 40),
    p_source,
    left(coalesce(p_source_ref, ''), 200),
    p_cards,
    now()
  )
  on conflict (room_id, user_id) do update
  set name = excluded.name, format = excluded.format, source = excluded.source,
      source_ref = excluded.source_ref, cards = excluded.cards, updated_at = now();

  v_summary := private.deal_cards(p_room, v_uid);
  v_event := private.emit(p_room, v_uid, 'deck.loaded', v_summary || jsonb_build_object('format', left(coalesce(p_format, ''), 40)));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- Vuelve a repartir las cartas propias desde el mazo guardado.
create function public.reload_deck(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_deck public.decks;
  v_event public.game_events;
begin
  perform private.lock_room_for_member(p_room, v_uid);
  select * into v_deck from public.decks where room_id = p_room and user_id = v_uid;
  if not found then
    raise exception 'no_deck' using errcode = 'P0002';
  end if;
  v_event := private.emit(p_room, v_uid, 'deck.loaded',
    private.deal_cards(p_room, v_uid) || jsonb_build_object('format', v_deck.format));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- ---------------------------------------------------------------------------
-- API: biblioteca y movimientos
-- ---------------------------------------------------------------------------

create function public.draw_cards(p_room uuid, p_count int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_base double precision := private.now_position();
  v_cards jsonb;
  v_count int;
  v_event public.game_events;
begin
  if p_count is null or p_count not between 1 and 99 then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  with top as (
    select id, row_number() over (order by position) as rn
    from public.room_cards
    where room_id = p_room and owner_id = v_uid and zone = 'library'
    order by position
    limit p_count
  ), moved as (
    update public.room_cards c
    set zone = 'hand', position = v_base + top.rn / 1000000.0, face_down = false
    from top
    where c.id = top.id
    returning c.id, c.scryfall_id, c.position
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'scryfallId', scryfall_id) order by position), '[]'::jsonb),
         count(*)
  into v_cards, v_count
  from moved;

  if v_count = 0 then
    raise exception 'library_empty' using errcode = 'P0002';
  end if;

  v_event := private.emit(p_room, v_uid, 'cards.drawn', jsonb_build_object('count', v_count));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)), 'cards', v_cards);
end;
$$;

create function public.shuffle_library(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_count int;
  v_event public.game_events;
begin
  perform private.lock_room_for_member(p_room, v_uid);
  update public.room_cards set position = random()
  where room_id = p_room and owner_id = v_uid and zone = 'library';
  get diagnostics v_count = row_count;
  v_event := private.emit(p_room, v_uid, 'library.shuffled', jsonb_build_object('count', v_count));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- Devuelve las primeras N cartas (solo al dueño). N >= tamaño = buscar en toda la biblioteca.
create function public.peek_library(p_room uuid, p_count int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_total int;
  v_cards jsonb;
  v_event public.game_events;
begin
  if p_count is null or p_count not between 1 and 999 then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  select count(*) into v_total from public.room_cards
  where room_id = p_room and owner_id = v_uid and zone = 'library';

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'scryfallId', scryfall_id) order by position), '[]'::jsonb)
  into v_cards
  from (
    select id, scryfall_id, position from public.room_cards
    where room_id = p_room and owner_id = v_uid and zone = 'library'
    order by position
    limit p_count
  ) top;

  v_event := private.emit(p_room, v_uid, 'library.peeked', jsonb_build_object(
    'count', least(p_count, v_total),
    'all', p_count >= v_total
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)), 'cards', v_cards);
end;
$$;

-- Mueve una carta propia. p_to: library_top, library_bottom, hand, battlefield,
-- graveyard, exile, command, sideboard. Boca abajo solo en campo o exilio.
create function public.move_card(p_room uuid, p_card uuid, p_to text, p_face_down boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_card public.room_cards;
  v_zone text;
  v_place text;
  v_position double precision;
  v_face_down boolean;
  v_event public.game_events;
begin
  if p_to is null or p_to not in (
    'library_top', 'library_bottom', 'hand', 'battlefield', 'graveyard', 'exile', 'command', 'sideboard'
  ) then
    raise exception 'invalid_zone' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);
  v_card := private.lock_own_card(p_room, p_card, v_uid);

  v_zone := case when p_to like 'library_%' then 'library' else p_to end;
  v_place := case p_to when 'library_top' then 'top' when 'library_bottom' then 'bottom' else null end;
  v_face_down := coalesce(p_face_down, false) and v_zone in ('battlefield', 'exile');

  if v_zone = v_card.zone and v_zone <> 'library' and v_face_down = v_card.face_down then
    return jsonb_build_object('events', '[]'::jsonb);
  end if;

  v_position := case p_to
    when 'library_top' then (
      select coalesce(min(position), 0) - 1 from public.room_cards
      where room_id = p_room and owner_id = v_uid and zone = 'library' and id <> p_card)
    when 'library_bottom' then (
      select coalesce(max(position), 0) + 1 from public.room_cards
      where room_id = p_room and owner_id = v_uid and zone = 'library' and id <> p_card)
    else private.now_position()
  end;

  update public.room_cards
  set zone = v_zone, position = v_position, face_down = v_face_down
  where id = p_card;

  v_event := private.emit(p_room, v_uid, 'card.moved', jsonb_build_object(
    'cardId', p_card,
    'from', v_card.zone,
    'to', v_zone,
    'place', v_place,
    'faceDown', v_face_down,
    'scryfallId', case when private.is_public_zone(v_zone) and not v_face_down then v_card.scryfall_id end
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- Voltea boca abajo / boca arriba una carta propia en campo o exilio.
create function public.flip_card(p_room uuid, p_card uuid, p_face_down boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_card public.room_cards;
  v_event public.game_events;
begin
  perform private.lock_room_for_member(p_room, v_uid);
  v_card := private.lock_own_card(p_room, p_card, v_uid);
  if v_card.zone not in ('battlefield', 'exile') then
    raise exception 'invalid_zone' using errcode = '22023';
  end if;
  if v_card.face_down = coalesce(p_face_down, false) then
    return jsonb_build_object('events', '[]'::jsonb);
  end if;

  update public.room_cards set face_down = coalesce(p_face_down, false) where id = p_card;
  v_event := private.emit(p_room, v_uid, 'card.flipped', jsonb_build_object(
    'cardId', p_card,
    'faceDown', coalesce(p_face_down, false),
    'scryfallId', case when coalesce(p_face_down, false) then null else v_card.scryfall_id end
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- Mulligan de comodidad: mano a la biblioteca, barajar y robar N.
create function public.mulligan(p_room uuid, p_draw int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_returned int;
  v_base double precision := private.now_position();
  v_cards jsonb;
  v_drawn int;
  v_event public.game_events;
begin
  if p_draw is null or p_draw not between 0 and 20 then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  update public.room_cards set zone = 'library'
  where room_id = p_room and owner_id = v_uid and zone = 'hand';
  get diagnostics v_returned = row_count;

  update public.room_cards set position = random()
  where room_id = p_room and owner_id = v_uid and zone = 'library';

  with top as (
    select id, row_number() over (order by position) as rn
    from public.room_cards
    where room_id = p_room and owner_id = v_uid and zone = 'library'
    order by position
    limit p_draw
  ), moved as (
    update public.room_cards c
    set zone = 'hand', position = v_base + top.rn / 1000000.0, face_down = false
    from top
    where c.id = top.id
    returning c.id, c.scryfall_id, c.position
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'scryfallId', scryfall_id) order by position), '[]'::jsonb),
         count(*)
  into v_cards, v_drawn
  from moved;

  v_event := private.emit(p_room, v_uid, 'mulligan.taken', jsonb_build_object(
    'returned', v_returned,
    'drawn', v_drawn
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)), 'cards', v_cards);
end;
$$;

-- ---------------------------------------------------------------------------
-- Funciones de Fase 1 que ahora tocan cartas
-- ---------------------------------------------------------------------------

-- Empezar (o reiniciar) reparte de nuevo las cartas de todos desde su mazo y baraja.
create or replace function public.start_game(p_room uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
  v_decks jsonb := '[]'::jsonb;
  v_seat record;
begin
  if v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;

  update public.rooms set status = 'playing' where id = p_room;

  for v_seat in select user_id from public.seats where room_id = p_room order by seat_index loop
    v_decks := v_decks || jsonb_build_array(private.deal_cards(p_room, v_seat.user_id));
  end loop;

  perform private.emit(p_room, v_uid, 'game.started', jsonb_build_object(
    'format', v_room.format,
    'settings', v_room.settings,
    'seats', private.seating(p_room),
    'decks', v_decks
  ));
end;
$$;

-- Al levantarse, sus cartas salen de la mesa (el mazo queda guardado).
create or replace function public.leave_room(p_room uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
  v_new_host uuid;
begin
  delete from public.seats where room_id = p_room and user_id = v_uid;
  delete from public.room_cards where room_id = p_room and owner_id = v_uid;
  perform private.emit(p_room, v_uid, 'seat.left', '{}'::jsonb);

  if v_room.host_id = v_uid then
    select user_id into v_new_host
    from public.seats where room_id = p_room
    order by seat_index
    limit 1;

    if v_new_host is not null then
      update public.rooms set host_id = v_new_host where id = p_room;
      perform private.emit(p_room, v_uid, 'room.host_changed', jsonb_build_object('hostId', v_new_host));
    end if;
  end if;

  if not exists (select 1 from public.seats where room_id = p_room) then
    update public.rooms set status = 'finished' where id = p_room;
  end if;
end;
$$;

create or replace function public.append_event(p_room uuid, p_type text, p_payload jsonb)
returns public.game_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  if p_type is null or p_type not in (
    'life.adjusted',
    'life.set',
    'turn.passed',
    'turn.set',
    'phase.set',
    'card.tapped',
    'cards.untapped_all',
    'card.transformed'
  ) then
    raise exception 'event_type_not_allowed' using errcode = '22023';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if octet_length(p_payload::text) > 4096 then
    raise exception 'payload_too_large' using errcode = '54000';
  end if;

  perform private.lock_room_for_member(p_room, v_uid);
  return private.emit(p_room, v_uid, p_type, p_payload);
end;
$$;

revoke all on function public.save_deck(uuid, text, text, text, text, jsonb) from public, anon;
revoke all on function public.reload_deck(uuid) from public, anon;
revoke all on function public.draw_cards(uuid, int) from public, anon;
revoke all on function public.shuffle_library(uuid) from public, anon;
revoke all on function public.peek_library(uuid, int) from public, anon;
revoke all on function public.move_card(uuid, uuid, text, boolean) from public, anon;
revoke all on function public.flip_card(uuid, uuid, boolean) from public, anon;
revoke all on function public.mulligan(uuid, int) from public, anon;

grant execute on function public.save_deck(uuid, text, text, text, text, jsonb) to authenticated;
grant execute on function public.reload_deck(uuid) to authenticated;
grant execute on function public.draw_cards(uuid, int) to authenticated;
grant execute on function public.shuffle_library(uuid) to authenticated;
grant execute on function public.peek_library(uuid, int) to authenticated;
grant execute on function public.move_card(uuid, uuid, text, boolean) to authenticated;
grant execute on function public.flip_card(uuid, uuid, boolean) to authenticated;
grant execute on function public.mulligan(uuid, int) to authenticated;
