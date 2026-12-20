-- Alex Premium 018 · Controle de fiado (aba Fiado do painel)
-- Rodar no Supabase (SQL Editor > New query > Run). Só cria objetos com prefixo ap018_.
-- Um registro por cliente: data = { name, phone, limit, note, entries: [{ type: buy|pay, date, due, amount, desc, method }] }
create table if not exists ap018_fiado (id text primary key, data jsonb not null, updated_at timestamptz default now());
alter table ap018_fiado enable row level security;
drop policy if exists ap018_admin_fiado on ap018_fiado;
create policy ap018_admin_fiado on ap018_fiado for all to authenticated
  using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
grant all on ap018_fiado to authenticated;
revoke all on ap018_fiado from anon;
