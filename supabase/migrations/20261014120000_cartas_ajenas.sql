-- MesaMTG · Jugar cartas del cementerio o del exilio de otra persona.
--
-- Cualquier jugador sentado puede poner en su campo una carta del cementerio o
-- del exilio de otro: la controla quien la puso, el dueño no cambia. Como en
-- la mesa física, la app no decide si se puede (eso lo dice la carta que lo
-- permite); solo lo refleja y lo deja en el log.
--
--   * room_cards.controller_id: quién la controla mientras está en el campo
--     (null = su dueño). Al dejar el campo vuelve a ser null y la carta va a las
--     zonas de su dueño (cementerio, exilio, mano o biblioteca del dueño).
--   * move_card acepta, además de las cartas propias: las que controlo en mi
--     campo, y las de un cementerio o exilio ajeno con destino a mi campo.
--   * card.moved lleva ownerId / fromPlayer / toPlayer para que el reducer sepa
--     de qué zonas sale y a cuáles entra (sin ellos, todo es del autor).

alter table public.room_cards
  add column controller_id uuid references public.profiles (id) on delete set null;

-- Quién tiene la carta en sus zonas: el controlador si lo hay, si no el dueño.
create function private.card_holder(p_card public.room_cards)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_card.controller_id, p_card.owner_id);
$$;

revoke all on function private.card_holder(public.room_cards) from public, anon, authenticated;

-- Al repartir de nuevo, lo ajeno que controlaba vuelve al campo de su dueño.
create or replace function private.deal_cards(p_room uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.room_cards set controller_id = null
  where room_id = p_room and controller_id = p_user;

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

-- Mueve una carta. p_to: library_top, library_bottom, hand, battlefield,
-- graveyard, exile, command, sideboard. Boca abajo solo en campo o exilio.
-- Puede moverla su dueño, quien la controla en su campo, o cualquiera que la
-- tome de un cementerio o exilio ajeno para ponerla en su propio campo.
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
    or (v_card.zone in ('graveyard', 'exile') and v_zone = 'battlefield')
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

-- Voltea boca abajo / boca arriba una carta que está en mis zonas (propia, o
-- ajena que controlo en mi campo).
create or replace function public.flip_card(p_room uuid, p_card uuid, p_face_down boolean)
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
  select * into v_card from public.room_cards where id = p_card and room_id = p_room for update;
  if not found then
    raise exception 'card_not_found' using errcode = 'P0002';
  end if;
  if private.card_holder(v_card) <> v_uid then
    raise exception 'not_card_owner' using errcode = '42501';
  end if;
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

-- Al levantarse, sus cartas salen de la mesa y lo ajeno que controlaba vuelve
-- al campo de su dueño (el mazo queda guardado).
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
  update public.room_cards set controller_id = null where room_id = p_room and controller_id = v_uid;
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
