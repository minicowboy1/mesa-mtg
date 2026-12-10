-- Rendimiento: índices para las consultas de la home y los borrados en cascada.
-- Idempotente: se puede correr más de una vez.

-- Home: `rooms` filtrada por RLS (is_room_member), sin finalizadas, más nuevas
-- primero, límite 8. Sin índice Postgres lee y ordena toda la tabla; con este
-- recorre por created_at y se detiene al juntar 8.
create index if not exists rooms_active_created_idx
  on public.rooms (created_at desc)
  where status <> 'finished';

-- rooms.host_id es FK a profiles con on delete cascade y no tenía índice:
-- borrar un perfil recorría rooms completa.
create index if not exists rooms_host_idx
  on public.rooms (host_id);

-- room_cards: las lecturas filtran por (room_id, owner_id) y ya las cubre
-- room_cards_owner_zone_idx; este cubre el on delete cascade desde profiles.
create index if not exists room_cards_owner_idx
  on public.room_cards (owner_id);

analyze public.rooms;
analyze public.room_cards;
