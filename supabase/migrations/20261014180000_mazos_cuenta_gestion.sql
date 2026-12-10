-- Mis mazos: renombrar, reemplazar la lista y borrar mazos guardados en la cuenta.
-- Requiere 20261010180000_mazos_cuenta.sql (tabla user_decks y save_user_deck).

-- Actualiza un mazo propio. Un argumento null deja ese campo como estaba; si
-- llegan cartas, se reemplaza el contenido completo (cartas, origen, comandante).
create function public.update_user_deck(
  p_id uuid,
  p_name text default null,
  p_format text default null,
  p_source text default null,
  p_source_ref text default null,
  p_command_label text default null,
  p_cards jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_name text := left(nullif(btrim(p_name), ''), 120);
  v_rows int;
begin
  if p_cards is not null then
    if p_source is null or p_source not in ('moxfield', 'list') then
      raise exception 'invalid_deck' using errcode = '22023';
    end if;
    perform private.validate_deck_cards(p_cards);
  end if;

  begin
    update public.user_decks
    set name = coalesce(v_name, name),
        format = coalesce(left(p_format, 40), format),
        source = coalesce(p_source, source),
        source_ref = case when p_cards is null then source_ref else left(coalesce(p_source_ref, ''), 200) end,
        command_label = coalesce(left(p_command_label, 240), command_label),
        cards = coalesce(p_cards, cards),
        updated_at = now()
    where id = p_id and user_id = v_uid;
    get diagnostics v_rows = row_count;
  exception when unique_violation then
    raise exception 'deck_name_taken' using errcode = '23505';
  end;

  if v_rows = 0 then
    raise exception 'deck_not_found' using errcode = 'P0002';
  end if;
  return p_id;
end;
$$;

revoke all on function public.update_user_deck(uuid, text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.update_user_deck(uuid, text, text, text, text, text, jsonb) to authenticated;

-- Borra un mazo propio. Las salas no se tocan: usan su copia en public.decks.
create function public.delete_user_deck(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
begin
  delete from public.user_decks where id = p_id and user_id = v_uid;
  if not found then
    raise exception 'deck_not_found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.delete_user_deck(uuid) from public, anon;
grant execute on function public.delete_user_deck(uuid) to authenticated;
