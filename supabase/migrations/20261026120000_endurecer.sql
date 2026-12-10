-- MesaMTG · Endurecer reglas de información oculta, expulsiones y Realtime.
-- Idempotente: se puede correr más de una vez.
--
--   1. move_card: nadie puede tomar una carta boca abajo de un exilio ajeno
--      (al moverla se publicaba su identidad, o pasaba a controlarla y podía
--      voltearla).
--   2. Barajar (shuffle_library y mulligan) cambia el id de las cartas de la
--      biblioteca: un id visto antes (en una carta revelada o robada) ya no
--      sirve para seguirla ni para volver a ponerla arriba sin mirar.
--   3. kick_from_room saca a la persona de los asientos y de los espectadores
--      a la vez, y spectate_room bloquea la sala: entrar a mirar en paralelo a
--      sentarse o a una expulsión ya no deja un acceso colgado.
--   4. Realtime: los miembros solo publican presencia (broadcast no se usa).
--   5. Índices para los on delete de profiles que faltaban.

-- 1 -------------------------------------------------------------------------

create or replace function public.move_card(p_room uuid, p_card uuid, p_to text, p_face_down boolean default false)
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
  v_controller uuid;
  v_event public.game_events;
begin
  if p_to is null or p_to not in (
    'library_top', 'library_bottom', 'hand', 'battlefield', 'graveyard', 'exile', 'command', 'sideboard'
  ) then
    raise exception 'invalid_zone' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  select * into v_card from public.room_cards where id = p_card and room_id = p_room for update;
  if not found then
    raise exception 'card_not_found' using errcode = 'P0002';
  end if;

  v_zone := case when p_to like 'library_%' then 'library' else p_to end;

  if not (
    v_card.owner_id = v_uid
    or (v_card.zone = 'battlefield' and v_card.controller_id = v_uid)
    -- Boca abajo no: tomarla la revelaría (card.moved publica su identidad).
    or (v_card.zone in ('graveyard', 'exile') and not v_card.face_down and v_zone = 'battlefield')
  ) then
    raise exception 'not_card_owner' using errcode = '42501';
  end if;

  v_place := case p_to when 'library_top' then 'top' when 'library_bottom' then 'bottom' else null end;
  v_face_down := coalesce(p_face_down, false) and v_zone in ('battlefield', 'exile');
  -- En el campo la controla quien la mueve (si no es el dueño); fuera del campo, nadie.
  v_controller := case when v_zone = 'battlefield' and v_uid <> v_card.owner_id then v_uid end;

  if v_zone = v_card.zone and v_zone <> 'library' and v_face_down = v_card.face_down
     and v_controller is not distinct from v_card.controller_id then
    return jsonb_build_object('events', '[]'::jsonb);
  end if;

  v_position := case p_to
    when 'library_top' then (
      select coalesce(min(position), 0) - 1 from public.room_cards
      where room_id = p_room and owner_id = v_card.owner_id and zone = 'library' and id <> p_card)
    when 'library_bottom' then (
      select coalesce(max(position), 0) + 1 from public.room_cards
      where room_id = p_room and owner_id = v_card.owner_id and zone = 'library' and id <> p_card)
    else private.now_position()
  end;

  update public.room_cards
  set zone = v_zone, position = v_position, face_down = v_face_down, controller_id = v_controller
  where id = p_card;

  v_event := private.emit(p_room, v_uid, 'card.moved', jsonb_build_object(
    'cardId', p_card,
    'from', v_card.zone,
    'to', v_zone,
    'place', v_place,
    'faceDown', v_face_down,
    'scryfallId', case when private.is_public_zone(v_zone) and not v_face_down then v_card.scryfall_id end,
    'ownerId', v_card.owner_id,
    'fromPlayer', private.card_holder(v_card),
    'toPlayer', coalesce(v_controller, v_card.owner_id)
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- 2 -------------------------------------------------------------------------

create or replace function public.shuffle_library(p_room uuid)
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
  update public.room_cards set position = random(), id = gen_random_uuid()
  where room_id = p_room and owner_id = v_uid and zone = 'library';
  get diagnostics v_count = row_count;
  v_event := private.emit(p_room, v_uid, 'library.shuffled', jsonb_build_object('count', v_count));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

create or replace function public.mulligan(p_room uuid, p_draw int)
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

  update public.room_cards set position = random(), id = gen_random_uuid()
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

-- 3 -------------------------------------------------------------------------

create or replace function public.kick_from_room(p_room uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
  v_seated boolean;
begin
  if v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;
  if p_user is null or p_user = v_uid then
    raise exception 'cannot_kick_self' using errcode = '22023';
  end if;

  v_seated := exists (select 1 from public.seats where room_id = p_room and user_id = p_user);

  if v_seated then
    -- Igual que leave_room: sus cartas salen de la mesa y lo ajeno que
    -- controlaba vuelve al campo de su dueño (su mazo queda guardado).
    delete from public.seats where room_id = p_room and user_id = p_user;
    update public.room_cards set controller_id = null where room_id = p_room and controller_id = p_user;
    delete from public.room_cards where room_id = p_room and owner_id = p_user;
  end if;
  -- Siempre: si quedó también como espectador, deja de leer la sala.
  delete from public.room_spectators where room_id = p_room and user_id = p_user;

  insert into public.room_bans (room_id, user_id, banned_by)
  values (p_room, p_user, v_uid)
  on conflict (room_id, user_id) do update set banned_by = excluded.banned_by, created_at = now();

  perform private.emit(p_room, v_uid, 'room.kicked', jsonb_build_object(
    'userId', p_user,
    'seated', v_seated
  ));
end;
$$;

create or replace function public.spectate_room(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room uuid;
begin
  -- for share: espera a un join_room o kick_from_room en curso (toman la sala
  -- for update) para ver su asiento o su veto ya confirmados.
  select id into v_room from public.rooms where code = upper(btrim(p_code)) for share;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.seats where room_id = v_room and user_id = v_uid) then
    return v_room;
  end if;
  if exists (select 1 from public.room_bans where room_id = v_room and user_id = v_uid) then
    raise exception 'banned_from_room' using errcode = '42501';
  end if;
  if (select count(*) from public.room_spectators where room_id = v_room) >= 30 then
    raise exception 'too_many_spectators' using errcode = '53400';
  end if;
  insert into public.room_spectators (room_id, user_id) values (v_room, v_uid)
  on conflict do nothing;
  return v_room;
end;
$$;

-- Si alguien quedó sentado y mirando a la vez antes de esta migración.
delete from public.room_spectators w
using public.seats s
where s.room_id = w.room_id and s.user_id = w.user_id;

-- 4 -------------------------------------------------------------------------

drop policy if exists "miembros publican en su sala" on realtime.messages;
create policy "miembros publican en su sala"
  on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and private.can_use_room_topic((select realtime.topic()))
  );

-- 5 -------------------------------------------------------------------------

create index if not exists game_events_user_idx on public.game_events (user_id);
create index if not exists room_cards_controller_idx on public.room_cards (controller_id) where controller_id is not null;
create index if not exists room_bans_banned_by_idx on public.room_bans (banned_by) where banned_by is not null;
create index if not exists decks_user_idx on public.decks (user_id);
