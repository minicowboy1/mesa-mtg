-- MesaMTG · Biblioteca (millear, exiliar, revelar y acomodar), «Scry de vela»
-- con nombre propio en el log, y chat de texto de la sala.
--
-- La biblioteca sigue sin poder leerse: todo pasa por funciones security
-- definer del dueño. Lo que queda a la vista (cementerio, exilio boca arriba,
-- cartas reveladas) viaja en el log; el orden de lo que vuelve a la
-- biblioteca, no.

-- ---------------------------------------------------------------------------
-- Millear / exiliar desde arriba de la biblioteca
-- ---------------------------------------------------------------------------

-- p_mode (opcional) calcula la cantidad con la biblioteca real:
--   half_up / half_down = la mitad redondeada hacia arriba / abajo, all = toda.
-- Sin p_mode se usan p_count cartas. p_to: graveyard o exile (boca abajo solo en exilio).
create function public.mill_library(
  p_room uuid,
  p_count int,
  p_to text default 'graveyard',
  p_mode text default null,
  p_face_down boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_base double precision := private.now_position();
  v_total int;
  v_want int;
  v_face_down boolean := coalesce(p_face_down, false) and p_to = 'exile';
  v_cards jsonb;
  v_count int;
  v_event public.game_events;
begin
  if p_to is null or p_to not in ('graveyard', 'exile') then
    raise exception 'invalid_zone' using errcode = '22023';
  end if;
  if p_mode is not null and p_mode not in ('half_up', 'half_down', 'all') then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  if p_mode is null and (p_count is null or p_count not between 1 and 999) then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  select count(*) into v_total from public.room_cards
  where room_id = p_room and owner_id = v_uid and zone = 'library';
  if v_total = 0 then
    raise exception 'library_empty' using errcode = 'P0002';
  end if;

  v_want := case p_mode
    when 'half_up' then (v_total + 1) / 2
    when 'half_down' then v_total / 2
    when 'all' then v_total
    else p_count
  end;
  if v_want = 0 then
    return jsonb_build_object('events', '[]'::jsonb);
  end if;

  -- La de arriba cae primero: la última en caer queda encima de la pila.
  with top as (
    select id, row_number() over (order by position) as rn
    from public.room_cards
    where room_id = p_room and owner_id = v_uid and zone = 'library'
    order by position
    limit v_want
  ), moved as (
    update public.room_cards c
    set zone = p_to, position = v_base + top.rn / 1000000.0, face_down = v_face_down
    from top
    where c.id = top.id
    returning c.id, c.scryfall_id, c.position
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id,
           'scryfallId', case when v_face_down then null else scryfall_id end
         ) order by position), '[]'::jsonb),
         count(*)
  into v_cards, v_count
  from moved;

  v_event := private.emit(p_room, v_uid, 'cards.milled', jsonb_build_object(
    'to', p_to,
    'faceDown', v_face_down,
    'mode', p_mode,
    'cards', v_cards
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Revelar las primeras N (todos las ven) y acomodarlas arriba o al fondo
-- ---------------------------------------------------------------------------

create function public.reveal_library(p_room uuid, p_count int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_cards jsonb;
  v_count int;
  v_event public.game_events;
begin
  if p_count is null or p_count not between 1 and 60 then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'scryfallId', scryfall_id) order by position), '[]'::jsonb),
         count(*)
  into v_cards, v_count
  from (
    select id, scryfall_id, position from public.room_cards
    where room_id = p_room and owner_id = v_uid and zone = 'library'
    order by position
    limit p_count
  ) top;

  if v_count = 0 then
    raise exception 'library_empty' using errcode = 'P0002';
  end if;

  v_event := private.emit(p_room, v_uid, 'library.revealed', jsonb_build_object('cards', v_cards));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)), 'cards', v_cards);
end;
$$;

-- Pone cartas propias de la biblioteca arriba (p_top, la primera queda
-- encima de todo) y al fondo (p_bottom, la última queda hasta abajo).
-- El log solo dice cuántas fueron a cada lado.
create function public.arrange_library(p_room uuid, p_top uuid[], p_bottom uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_top uuid[] := coalesce(p_top, '{}');
  v_bottom uuid[] := coalesce(p_bottom, '{}');
  v_all uuid[] := coalesce(p_top, '{}') || coalesce(p_bottom, '{}');
  v_min double precision;
  v_max double precision;
  v_found int;
  v_event public.game_events;
begin
  if cardinality(v_all) = 0 then
    return jsonb_build_object('events', '[]'::jsonb);
  end if;
  if cardinality(v_all) > 99
     or (select count(distinct x) from unnest(v_all) as x) <> cardinality(v_all) then
    raise exception 'invalid_count' using errcode = '22023';
  end if;
  perform private.lock_room_for_member(p_room, v_uid);

  select count(*) into v_found from public.room_cards
  where room_id = p_room and owner_id = v_uid and zone = 'library' and id = any (v_all);
  if v_found <> cardinality(v_all) then
    raise exception 'card_not_found' using errcode = 'P0002';
  end if;

  select coalesce(min(position), 0), coalesce(max(position), 0) into v_min, v_max
  from public.room_cards
  where room_id = p_room and owner_id = v_uid and zone = 'library' and not (id = any (v_all));

  update public.room_cards c
  set position = v_min - (cardinality(v_top) - t.i + 1)
  from unnest(v_top) with ordinality as t(id, i)
  where c.id = t.id;

  update public.room_cards c
  set position = v_max + b.i
  from unnest(v_bottom) with ordinality as b(id, i)
  where c.id = b.id;

  v_event := private.emit(p_room, v_uid, 'library.arranged', jsonb_build_object(
    'top', cardinality(v_top),
    'bottom', cardinality(v_bottom)
  ));
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Mirar la biblioteca: p_candle marca el «Scry de vela» para el log
-- ---------------------------------------------------------------------------

drop function public.peek_library(uuid, int);

create function public.peek_library(p_room uuid, p_count int, p_candle boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_total int;
  v_cards jsonb;
  v_payload jsonb;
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

  v_payload := jsonb_build_object('count', least(p_count, v_total), 'all', p_count >= v_total);
  if coalesce(p_candle, false) then
    v_payload := v_payload || jsonb_build_object('candle', true);
  end if;
  v_event := private.emit(p_room, v_uid, 'library.peeked', v_payload);
  return jsonb_build_object('events', jsonb_build_array(to_jsonb(v_event)), 'cards', v_cards);
end;
$$;

-- ---------------------------------------------------------------------------
-- append_event: los eventos nuevos de biblioteca solo los emite el servidor
-- ---------------------------------------------------------------------------

create or replace function public.append_event(p_room uuid, p_type text, p_payload jsonb)
returns public.game_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  if p_type is null
     or p_type !~ '^[a-z_]+\.[a-z_]+$'
     or p_type ~ '^(room|seat)\.'
     or p_type in (
       'game.started',
       'deck.loaded',
       'cards.drawn',
       'cards.milled',
       'library.shuffled',
       'library.peeked',
       'library.revealed',
       'library.arranged',
       'card.moved',
       'card.flipped',
       'mulligan.taken'
     ) then
    raise exception 'event_type_not_allowed' using errcode = '22023';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if octet_length(p_payload::text) > 8192 then
    raise exception 'payload_too_large' using errcode = '54000';
  end if;

  perform private.lock_room_for_member(p_room, v_uid);
  return private.emit(p_room, v_uid, p_type, p_payload);
end;
$$;

-- ---------------------------------------------------------------------------
-- Chat de la sala (jugadores sentados y espectadores)
-- ---------------------------------------------------------------------------

-- Fuera de game_events: no cambia el estado de la mesa ni el seq.
create table public.room_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create index room_messages_room_idx on public.room_messages (room_id, id);
create index room_messages_user_idx on public.room_messages (user_id, created_at);

alter table public.room_messages enable row level security;
revoke all on public.room_messages from anon, authenticated;
grant select on public.room_messages to authenticated;

create policy "miembros leen el chat de su sala"
  on public.room_messages for select to authenticated
  using (public.is_room_member(room_id));

-- Sentados o espectadores. Freno simple: máximo 8 mensajes cada 10 segundos.
create function public.send_chat_message(p_room uuid, p_body text)
returns public.room_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_body text := btrim(coalesce(p_body, ''));
  v_message public.room_messages;
begin
  if char_length(v_body) not between 1 and 500 then
    raise exception 'invalid_message' using errcode = '22023';
  end if;
  if not exists (select 1 from public.rooms where id = p_room) then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;
  if not public.is_room_member(p_room) then
    raise exception 'not_in_room' using errcode = '42501';
  end if;
  if (select count(*) from public.room_messages
      where user_id = v_uid and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'too_fast' using errcode = '54000';
  end if;

  insert into public.room_messages (room_id, user_id, body)
  values (p_room, v_uid, v_body)
  returning * into v_message;
  return v_message;
end;
$$;

alter publication supabase_realtime add table public.room_messages;

revoke all on function public.mill_library(uuid, int, text, text, boolean) from public, anon;
revoke all on function public.reveal_library(uuid, int) from public, anon;
revoke all on function public.arrange_library(uuid, uuid[], uuid[]) from public, anon;
revoke all on function public.peek_library(uuid, int, boolean) from public, anon;
revoke all on function public.send_chat_message(uuid, text) from public, anon;

grant execute on function public.mill_library(uuid, int, text, text, boolean) to authenticated;
grant execute on function public.reveal_library(uuid, int) to authenticated;
grant execute on function public.arrange_library(uuid, uuid[], uuid[]) to authenticated;
grant execute on function public.peek_library(uuid, int, boolean) to authenticated;
grant execute on function public.send_chat_message(uuid, text) to authenticated;
