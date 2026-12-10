-- MesaMTG · Fase 1: perfiles, salas, asientos y log de eventos.
--
-- Principios:
--   * game_events es la fuente de verdad del estado de mesa (vida, turno, fase...).
--     Los clientes lo reducen en orden de seq. No hay columnas de vida en seats.
--   * Ningún cliente escribe tablas directamente: todo pasa por funciones
--     security definer que fijan user_id = auth.uid() y asignan seq de forma atómica.
--   * Solo los miembros de una sala (filas en seats) pueden leer sala, asientos y eventos.
--   * No se valida ninguna regla de Magic. Solo integridad de datos y membresía.

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------------
-- Perfiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 32),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Solo nombres visibles; app privada entre amigos.
create policy "perfiles visibles para usuarios autenticados"
  on public.profiles for select to authenticated
  using (true);

create policy "cada quien edita su perfil"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create function private.default_display_name(p_email text, p_meta jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(
    coalesce(
      nullif(btrim(p_meta ->> 'display_name'), ''),
      nullif(split_part(coalesce(p_email, ''), '@', 1), ''),
      'Jugador'
    ),
    32
  );
$$;

create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, private.default_display_name(new.email, new.raw_user_meta_data))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Usuarios que ya existían antes de esta migración.
insert into public.profiles (id, display_name)
select u.id, private.default_display_name(u.email, u.raw_user_meta_data)
from auth.users u
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Salas y asientos
-- ---------------------------------------------------------------------------

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  host_id uuid not null references public.profiles (id) on delete cascade,
  format text not null default 'commander'
    check (format in ('commander', 'two_headed_giant', 'rey_torre', 'duel', 'free')),
  -- Configuración de mesa (p. ej. {"startingLife": 40}). Ver private.validate_settings.
  settings jsonb not null default '{}'::jsonb,
  rules_note text not null default '' check (char_length(rules_note) <= 2000),
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  last_seq bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.seats (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  seat_index smallint not null check (seat_index between 0 and 5),
  team_index smallint check (team_index between 0 and 1),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id),
  -- Diferida para poder intercambiar asientos en una transacción.
  constraint seats_room_seat_unique unique (room_id, seat_index) deferrable initially deferred
);

create index seats_user_idx on public.seats (user_id);

create table public.game_events (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms (id) on delete cascade,
  seq bigint not null,
  user_id uuid references public.profiles (id) on delete set null,
  type text not null check (type ~ '^[a-z_]+\.[a-z_]+$'),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  constraint game_events_room_seq_unique unique (room_id, seq)
);

alter table public.rooms enable row level security;
alter table public.seats enable row level security;
alter table public.game_events enable row level security;

create function public.is_room_member(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.seats s
    where s.room_id = p_room and s.user_id = (select auth.uid())
  );
$$;

create policy "miembros leen la sala"
  on public.rooms for select to authenticated
  using (public.is_room_member(id));

create policy "miembros leen los asientos"
  on public.seats for select to authenticated
  using (public.is_room_member(room_id));

create policy "miembros leen los eventos"
  on public.game_events for select to authenticated
  using (public.is_room_member(room_id));

-- Sin políticas de escritura: todo pasa por las funciones de abajo.
revoke insert, update, delete, truncate on public.rooms, public.seats, public.game_events from anon, authenticated;
revoke all on public.rooms, public.seats, public.game_events from anon;
grant select on public.rooms, public.seats, public.game_events to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers internos (schema private, no expuesto por la API)
-- ---------------------------------------------------------------------------

-- 6 caracteres sin 0/O/1/I. gen_random_uuid() usa un generador criptográfico;
-- los bytes 0..5 de un UUID v4 son completamente aleatorios y 256 % 32 = 0.
create function private.random_room_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select string_agg(
    substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(b, i) % 32) + 1, 1),
    '' order by i
  )
  from (select uuid_send(gen_random_uuid()) as b) r, generate_series(0, 5) as i;
$$;

-- En Two-Headed Giant los compañeros se sientan juntos: asientos 0-1 equipo 0, 2-3 equipo 1.
create function private.team_for_seat(p_format text, p_seat smallint)
returns smallint
language sql
immutable
set search_path = ''
as $$
  select case
    when p_format = 'two_headed_giant' and p_seat between 0 and 3 then (p_seat / 2)::smallint
    else null
  end;
$$;

create function private.validate_settings(p_settings jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_life jsonb;
begin
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'invalid_settings' using errcode = '22023';
  end if;
  v_life := p_settings -> 'startingLife';
  if v_life is null
     or jsonb_typeof(v_life) <> 'number'
     or (v_life #>> '{}')::numeric <> trunc((v_life #>> '{}')::numeric)
     or (v_life #>> '{}')::numeric not between 1 and 999 then
    raise exception 'invalid_starting_life' using errcode = '22023';
  end if;
  return jsonb_build_object('startingLife', (v_life #>> '{}')::int);
end;
$$;

create function private.validate_format(p_format text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_format is null or p_format not in ('commander', 'two_headed_giant', 'rey_torre', 'duel', 'free') then
    raise exception 'invalid_format' using errcode = '22023';
  end if;
  return p_format;
end;
$$;

-- Asigna el siguiente seq de la sala (bloquea la fila de rooms) y agrega el evento.
create function private.emit(p_room uuid, p_user uuid, p_type text, p_payload jsonb)
returns public.game_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq bigint;
  v_event public.game_events;
begin
  update public.rooms set last_seq = last_seq + 1
  where id = p_room
  returning last_seq into v_seq;

  if v_seq is null then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;

  insert into public.game_events (room_id, seq, user_id, type, payload)
  values (p_room, v_seq, p_user, p_type, coalesce(p_payload, '{}'::jsonb))
  returning * into v_event;

  return v_event;
end;
$$;

create function private.seating(p_room uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('userId', s.user_id, 'seatIndex', s.seat_index, 'teamIndex', s.team_index)
      order by s.seat_index
    ),
    '[]'::jsonb
  )
  from public.seats s
  where s.room_id = p_room;
$$;

create function private.require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return v_uid;
end;
$$;

-- Bloquea la sala y comprueba que quien llama está sentada en ella.
create function private.lock_room_for_member(p_room uuid, p_uid uuid)
returns public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
begin
  select * into v_room from public.rooms where id = p_room for update;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.seats where room_id = p_room and user_id = p_uid) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  return v_room;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- API pública (RPC)
-- ---------------------------------------------------------------------------

-- Vista previa para quien abre un link /room/CODE sin estar sentado.
create function public.room_preview(p_code text)
returns table (
  room_id uuid,
  code text,
  format text,
  status text,
  host_name text,
  player_count int,
  is_member boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.code, r.format, r.status, p.display_name,
         (select count(*)::int from public.seats s where s.room_id = r.id),
         exists (select 1 from public.seats s where s.room_id = r.id and s.user_id = (select auth.uid()))
  from public.rooms r
  join public.profiles p on p.id = r.host_id
  where (select auth.uid()) is not null
    and r.code = upper(btrim(p_code));
$$;

create function public.create_room(p_format text, p_settings jsonb, p_rules_note text default '')
returns public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_format text := private.validate_format(p_format);
  v_settings jsonb := private.validate_settings(p_settings);
  v_room public.rooms;
  v_team smallint := private.team_for_seat(v_format, 0::smallint);
  v_attempt int := 0;
begin
  loop
    v_attempt := v_attempt + 1;
    begin
      insert into public.rooms (code, host_id, format, settings, rules_note)
      values (private.random_room_code(), v_uid, v_format, v_settings, coalesce(p_rules_note, ''))
      returning * into v_room;
      exit;
    exception when unique_violation then
      if v_attempt >= 8 then
        raise;
      end if;
    end;
  end loop;

  insert into public.seats (room_id, user_id, seat_index, team_index)
  values (v_room.id, v_uid, 0, v_team);

  perform private.emit(v_room.id, v_uid, 'room.created', jsonb_build_object(
    'hostId', v_uid,
    'format', v_room.format,
    'settings', v_room.settings,
    'rulesNote', v_room.rules_note
  ));
  perform private.emit(v_room.id, v_uid, 'seat.joined', jsonb_build_object(
    'seatIndex', 0,
    'teamIndex', v_team
  ));

  select * into v_room from public.rooms where id = v_room.id;
  return v_room;
end;
$$;

create function public.join_room(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms;
  v_seat smallint;
  v_team smallint;
begin
  select * into v_room from public.rooms where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.seats where room_id = v_room.id and user_id = v_uid) then
    return v_room.id;
  end if;

  -- Una sala vacía vuelve al lobby y quien llega primero queda de anfitrión.
  if not exists (select 1 from public.seats where room_id = v_room.id) then
    update public.rooms set status = 'lobby', host_id = v_uid where id = v_room.id;
    if v_room.host_id <> v_uid then
      perform private.emit(v_room.id, v_uid, 'room.host_changed', jsonb_build_object('hostId', v_uid));
    end if;
  end if;

  select min(i)::smallint into v_seat
  from generate_series(0, 5) as i
  where not exists (select 1 from public.seats s where s.room_id = v_room.id and s.seat_index = i);

  if v_seat is null then
    raise exception 'room_full' using errcode = '53400';
  end if;

  v_team := private.team_for_seat(v_room.format, v_seat);

  insert into public.seats (room_id, user_id, seat_index, team_index)
  values (v_room.id, v_uid, v_seat, v_team);

  perform private.emit(v_room.id, v_uid, 'seat.joined', jsonb_build_object(
    'seatIndex', v_seat,
    'teamIndex', v_team
  ));

  return v_room.id;
end;
$$;

create function public.leave_room(p_room uuid)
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

-- Mueve a un jugador a otro asiento (si está ocupado, intercambian).
-- Cada quien se mueve a sí mismo; el anfitrión puede mover a cualquiera.
create function public.move_seat(p_room uuid, p_user uuid, p_seat_index int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
  v_from smallint;
  v_other uuid;
  v_to smallint;
  v_moves jsonb;
begin
  if p_seat_index is null or p_seat_index not between 0 and 5 then
    raise exception 'invalid_seat' using errcode = '22023';
  end if;
  v_to := p_seat_index::smallint;

  if p_user <> v_uid and v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;

  select seat_index into v_from from public.seats where room_id = p_room and user_id = p_user;
  if v_from is null then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  if v_from = v_to then
    return;
  end if;

  select user_id into v_other from public.seats where room_id = p_room and seat_index = v_to;

  update public.seats
  set seat_index = v_to, team_index = private.team_for_seat(v_room.format, v_to)
  where room_id = p_room and user_id = p_user;

  v_moves := jsonb_build_array(jsonb_build_object(
    'userId', p_user,
    'seatIndex', v_to,
    'teamIndex', private.team_for_seat(v_room.format, v_to)
  ));

  if v_other is not null then
    update public.seats
    set seat_index = v_from, team_index = private.team_for_seat(v_room.format, v_from)
    where room_id = p_room and user_id = v_other;

    v_moves := v_moves || jsonb_build_array(jsonb_build_object(
      'userId', v_other,
      'seatIndex', v_from,
      'teamIndex', private.team_for_seat(v_room.format, v_from)
    ));
  end if;

  perform private.emit(p_room, v_uid, 'seat.moved', jsonb_build_object('moves', v_moves));
end;
$$;

-- Solo el anfitrión. No reinicia la partida: eso lo hace start_game.
create function public.configure_room(p_room uuid, p_format text, p_settings jsonb, p_rules_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
  v_format text := private.validate_format(p_format);
  v_settings jsonb := private.validate_settings(p_settings);
begin
  if v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;

  update public.rooms
  set format = v_format, settings = v_settings, rules_note = coalesce(p_rules_note, '')
  where id = p_room;

  update public.seats
  set team_index = private.team_for_seat(v_format, seat_index)
  where room_id = p_room;

  perform private.emit(p_room, v_uid, 'room.configured', jsonb_build_object(
    'format', v_format,
    'settings', v_settings,
    'rulesNote', coalesce(p_rules_note, ''),
    'seats', private.seating(p_room)
  ));
end;
$$;

-- Empieza (o reinicia) la partida con la configuración actual. Solo el anfitrión.
create function public.start_game(p_room uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_room public.rooms := private.lock_room_for_member(p_room, v_uid);
begin
  if v_room.host_id <> v_uid then
    raise exception 'host_only' using errcode = '42501';
  end if;

  update public.rooms set status = 'playing' where id = p_room;

  perform private.emit(p_room, v_uid, 'game.started', jsonb_build_object(
    'format', v_room.format,
    'settings', v_room.settings,
    'seats', private.seating(p_room)
  ));
end;
$$;

-- Acciones de mesa de los jugadores. El servidor solo garantiza autor, orden y
-- membresía; qué significa cada evento lo decide el reducer del cliente.
create function public.append_event(p_room uuid, p_type text, p_payload jsonb)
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
    'phase.set'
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

revoke all on function public.room_preview(text) from public, anon;
revoke all on function public.create_room(text, jsonb, text) from public, anon;
revoke all on function public.join_room(text) from public, anon;
revoke all on function public.leave_room(uuid) from public, anon;
revoke all on function public.move_seat(uuid, uuid, int) from public, anon;
revoke all on function public.configure_room(uuid, text, jsonb, text) from public, anon;
revoke all on function public.start_game(uuid) from public, anon;
revoke all on function public.append_event(uuid, text, jsonb) from public, anon;
revoke all on function public.is_room_member(uuid) from public, anon;

grant execute on function public.room_preview(text) to authenticated;
grant execute on function public.create_room(text, jsonb, text) to authenticated;
grant execute on function public.join_room(text) to authenticated;
grant execute on function public.leave_room(uuid) to authenticated;
grant execute on function public.move_seat(uuid, uuid, int) to authenticated;
grant execute on function public.configure_room(uuid, text, jsonb, text) to authenticated;
grant execute on function public.start_game(uuid) to authenticated;
grant execute on function public.append_event(uuid, text, jsonb) to authenticated;
grant execute on function public.is_room_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

-- postgres_changes respeta RLS: cada cliente solo recibe eventos de sus salas.
alter publication supabase_realtime add table public.game_events;

-- Presencia en canales privados "room:<uuid>": solo miembros de la sala.
create function private.can_use_room_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_topic is null or p_topic !~ '^room:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.is_room_member(substr(p_topic, 6)::uuid);
end;
$$;

revoke all on function private.can_use_room_topic(text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.can_use_room_topic(text) to authenticated;

create policy "miembros escuchan su sala"
  on realtime.messages for select to authenticated
  using (
    realtime.messages.extension in ('presence', 'broadcast')
    and private.can_use_room_topic((select realtime.topic()))
  );

create policy "miembros publican en su sala"
  on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('presence', 'broadcast')
    and private.can_use_room_topic((select realtime.topic()))
  );
