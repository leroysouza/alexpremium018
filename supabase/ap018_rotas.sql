-- Alex Premium 018 · Rotas de entrega + app do entregador
-- Rodar no Supabase (SQL Editor). Só cria objetos com prefixo ap018_.
create extension if not exists pgcrypto with schema extensions;

create table if not exists ap018_couriers (id text primary key, data jsonb not null, updated_at timestamptz default now());
create table if not exists ap018_routes   (id text primary key, data jsonb not null, updated_at timestamptz default now());
alter table ap018_couriers enable row level security;
alter table ap018_routes   enable row level security;
drop policy if exists ap018_admin_couriers on ap018_couriers;
drop policy if exists ap018_admin_routes on ap018_routes;
create policy ap018_admin_couriers on ap018_couriers for all to authenticated
  using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
create policy ap018_admin_routes on ap018_routes for all to authenticated
  using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
grant all on ap018_couriers, ap018_routes to authenticated;
revoke all on ap018_couriers, ap018_routes from anon;

-- Admin define o PIN (guardado só como hash bcrypt)
create or replace function ap018_courier_set_pin(cid text, pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if coalesce(auth.jwt()->>'email', '') <> 'admin@alexpremium018.com' then raise exception 'forbidden'; end if;
  if pin !~ '^\d{6}$' then raise exception 'pin_6_digitos'; end if;
  update ap018_couriers set data = data || jsonb_build_object('pinHash', crypt(pin, gen_salt('bf', 8)), 'fails', 0), updated_at = now() where id = cid;
end $$;
revoke all on function ap018_courier_set_pin(text, text) from public, anon;
grant execute on function ap018_courier_set_pin(text, text) to authenticated;

-- Autenticação do entregador (celular + PIN), com bloqueio após 8 erros em 15 min.
-- Não lança exceção em erro de login para o contador de erros ser gravado.
drop function if exists ap018_courier_auth(text, text);
create or replace function ap018_courier_auth(phone text, pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c ap018_couriers; d text := regexp_replace(coalesce(phone, ''), '\D', '', 'g');
begin
  if length(d) < 10 then return jsonb_build_object('error', 'login_invalido'); end if;
  select * into c from ap018_couriers
   where right(regexp_replace(data->>'phone', '\D', '', 'g'), 11) = right(d, 11)
     and coalesce((data->>'active')::boolean, true) limit 1;
  if c.id is null then return jsonb_build_object('error', 'login_invalido'); end if;
  if coalesce((c.data->>'fails')::int, 0) >= 8 and (c.data->>'lastFail')::timestamptz > now() - interval '15 minutes' then
    return jsonb_build_object('error', 'bloqueado');
  end if;
  if c.data->>'pinHash' is null or crypt(coalesce(pin, ''), c.data->>'pinHash') <> c.data->>'pinHash' then
    update ap018_couriers set data = data || jsonb_build_object('fails', coalesce((data->>'fails')::int, 0) + 1, 'lastFail', now()) where id = c.id;
    return jsonb_build_object('error', 'login_invalido');
  end if;
  update ap018_couriers set data = data || jsonb_build_object('fails', 0, 'lastAccess', now()) where id = c.id;
  return jsonb_build_object('id', c.id, 'name', c.data->>'name');
end $$;
revoke all on function ap018_courier_auth(text, text) from public, anon, authenticated;

-- Rotas do entregador (planejadas, em rota e concluídas nos últimos 2 dias)
create or replace function ap018_courier_routes(phone text, pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c jsonb;
begin
  c := ap018_courier_auth(phone, pin);
  if c ? 'error' then return c; end if;
  return jsonb_build_object(
    'courier', c,
    'routes', coalesce((select jsonb_agg(r.data order by r.data->>'date', r.data->>'createdAt') from ap018_routes r
      where r.data->>'courierId' = c->>'id'
        and (r.data->>'status' in ('Planejada', 'Em rota')
             or (r.data->>'status' = 'Concluída' and (r.data->>'finishedAt')::timestamptz > now() - interval '2 days'))), '[]'::jsonb));
end $$;
revoke all on function ap018_courier_routes(text, text) from public;
grant execute on function ap018_courier_routes(text, text) to anon, authenticated;

-- Ações do entregador: start | stop (entregue / não entregue) | finish
create or replace function ap018_courier_update(phone text, pin text, rid text, act text, idx int, payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c jsonb; r ap018_routes; st jsonb; oid text; o jsonb; it jsonb; n int; collected numeric;
begin
  c := ap018_courier_auth(phone, pin);
  if c ? 'error' then return c; end if;
  select * into r from ap018_routes where id = rid and data->>'courierId' = c->>'id' for update;
  if r.id is null then raise exception 'rota_nao_encontrada'; end if;
  if r.data->>'status' in ('Cancelada') then raise exception 'rota_cancelada'; end if;

  if act = 'start' then
    r.data := r.data || jsonb_build_object('status', 'Em rota', 'startedAt', coalesce(r.data->>'startedAt', now()::text));
  elsif act = 'finish' then
    r.data := r.data || jsonb_build_object('status', 'Concluída', 'finishedAt', now());
  elsif act = 'stop' then
    n := jsonb_array_length(r.data->'stops');
    if idx is null or idx < 0 or idx >= n then raise exception 'parada_invalida'; end if;
    if coalesce(payload->>'status', '') not in ('Entregue', 'Não entregue', 'Pendente') then raise exception 'status_invalido'; end if;
    collected := greatest(0, coalesce((payload->>'collected')::numeric, 0));
    st := (r.data->'stops'->idx) || jsonb_build_object(
      'status', payload->>'status',
      'note', left(coalesce(payload->>'note', ''), 300),
      'collected', collected,
      'collectedVia', left(coalesce(payload->>'collectedVia', ''), 20),
      'at', now());
    r.data := jsonb_set(r.data, array['stops', idx::text], st);
    if r.data->>'status' = 'Planejada' then r.data := r.data || jsonb_build_object('status', 'Em rota', 'startedAt', now()); end if;

    -- reflete no pedido
    oid := st->>'orderId';
    select data into o from ap018_orders where id = oid for update;
    if o is not null then
      if payload->>'status' = 'Entregue' then
        if coalesce((o->>'stockDeducted')::boolean, false) = false and o->>'status' <> 'Cancelado' then
          for it in select * from jsonb_array_elements(o->'items') loop
            update ap018_products set
              data = data || jsonb_build_object(
                'stock', greatest(0, coalesce((data->>'stock')::int, 0) - greatest(0, (it->>'qty')::int)),
                'sold',  coalesce((data->>'sold')::int, 0) + greatest(0, (it->>'qty')::int)),
              updated_at = now()
            where id = it->>'productId';
          end loop;
          o := o || jsonb_build_object('stockDeducted', true);
        end if;
        o := o || jsonb_build_object('deliveryStatus', 'Entregue', 'deliveredAt', now(), 'deliveredBy', c->>'name', 'collected', collected, 'collectedVia', payload->>'collectedVia');
        if o->>'status' not in ('Enviado', 'Cancelado') then
          o := o || jsonb_build_object('status', 'Enviado', 'paidAt', coalesce(o->>'paidAt', now()::text),
            'history', coalesce(o->'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('status', 'Enviado', 'at', now(), 'by', 'Entregador ' || (c->>'name'))));
        end if;
      elsif payload->>'status' = 'Não entregue' then
        o := o || jsonb_build_object('deliveryStatus', 'Não entregue', 'deliveryNote', left(coalesce(payload->>'note', ''), 300), 'deliveryAt', now());
      else
        o := o - 'deliveryStatus';
      end if;
      update ap018_orders set data = o, updated_at = now() where id = oid;
    end if;
  else
    raise exception 'acao_invalida';
  end if;

  update ap018_routes set data = r.data, updated_at = now() where id = rid;
  return r.data;
end $$;
revoke all on function ap018_courier_update(text, text, text, text, int, jsonb) from public;
grant execute on function ap018_courier_update(text, text, text, text, int, jsonb) to anon, authenticated;

select 'ok' as status;
