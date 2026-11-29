-- buyN sync server (Supabase / PostgreSQL).  Run this file ONCE in the Supabase SQL editor.
-- Then put the project URL and the anon key in sync-config.js.
--
-- Rules enforced HERE (not only in the app):
--   * one link code = one shop. Only its hash is stored.
--   * the device that creates the code is the MAIN device; every other device is secondary.
--   * only the main device can disconnect a device, reset the shop, or dissolve the link.
--   * a disconnected device is refused at its next contact (DEVICE_REVOKED) and wipes itself.
--   * when the main device resets or restores data, the "epoch" changes: every secondary is refused
--     with EPOCH_CHANGED, wipes itself and downloads the main device's data again.
-- The tables are closed to the public key: everything goes through the functions below.

create sequence if not exists sync_seq;

create table if not exists sync_groups (
  code_hash   text primary key,
  main_device text not null,
  epoch       int  not null default 1,
  created_at  timestamptz not null default now()
);
create table if not exists sync_devices (
  code_hash text not null references sync_groups(code_hash) on delete cascade,
  device_id text not null,
  name      text,
  revoked   boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen timestamptz,
  primary key (code_hash, device_id)
);
create table if not exists sync_rows (
  code_hash text not null references sync_groups(code_hash) on delete cascade,
  t         text not null,
  k         text not null,
  d         jsonb not null,
  u         timestamptz not null,
  dev       text not null,
  seq       bigint not null default nextval('sync_seq'),
  primary key (code_hash, t, k)
);
create index if not exists sync_rows_seq on sync_rows (code_hash, seq);

alter table sync_groups  enable row level security;
alter table sync_devices enable row level security;
alter table sync_rows    enable row level security;
revoke all on sync_groups, sync_devices, sync_rows from anon, authenticated;

-- ---------------------------------------------------------------- helpers
create or replace function sync_hash(p_code text) returns text
language sql immutable as $$ select encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex') $$;

-- the caller must be a registered, not disconnected device of an existing group, with the current epoch
create or replace function sync_guard(p_code text, p_device text, p_epoch int, p_need_main boolean default false)
returns sync_groups language plpgsql security definer set search_path = public as $$
declare g sync_groups; dv sync_devices;
begin
  select * into g from sync_groups where code_hash = sync_hash(p_code);
  if not found then raise exception 'BAD_LINK_CODE'; end if;
  if g.main_device <> p_device then
    select * into dv from sync_devices where code_hash = g.code_hash and device_id = p_device;
    if not found or dv.revoked then raise exception 'DEVICE_REVOKED'; end if;
    if p_need_main then raise exception 'MAIN_ONLY'; end if;
    if p_epoch is distinct from g.epoch then raise exception 'EPOCH_CHANGED'; end if;
    update sync_devices set last_seen = now() where code_hash = g.code_hash and device_id = p_device;
  elsif p_epoch is not null and p_epoch <> g.epoch then
    raise exception 'EPOCH_CHANGED';
  end if;
  return g;
end $$;

-- ---------------------------------------------------------------- main device: create the link
create or replace function sync_create(p_code text, p_device text, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups;
begin
  if length(coalesce(p_code, '')) < 10 then raise exception 'WEAK_CODE'; end if;
  select * into g from sync_groups where code_hash = sync_hash(p_code);
  if found then
    if g.main_device = p_device then return jsonb_build_object('epoch', g.epoch); end if;
    raise exception 'CODE_TAKEN';
  end if;
  insert into sync_groups (code_hash, main_device) values (sync_hash(p_code), p_device) returning * into g;
  return jsonb_build_object('epoch', g.epoch);
end $$;

-- ---------------------------------------------------------------- secondary device: join (nothing is wiped here)
create or replace function sync_join(p_code text, p_device text, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups;
begin
  select * into g from sync_groups where code_hash = sync_hash(p_code);
  if not found then raise exception 'BAD_LINK_CODE'; end if;
  if g.main_device = p_device then raise exception 'IS_MAIN'; end if;
  insert into sync_devices (code_hash, device_id, name, last_seen) values (g.code_hash, p_device, p_name, now())
    on conflict (code_hash, device_id) do update set revoked = false, name = excluded.name, last_seen = now(), joined_at = now();
  return jsonb_build_object('epoch', g.epoch);
end $$;

-- ---------------------------------------------------------------- push / pull
-- append-only tables: a row is inserted once, never replaced. Other tables: the newer edit (u) wins.
create or replace function sync_push(p_code text, p_device text, p_epoch int, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups; r jsonb; append_only text[] := array['invoice_lines','stock_movements','cash_ledger','debt_ledger','invoice_settlements','price_history','audit_log','sku_registry'];
begin
  g := sync_guard(p_code, p_device, p_epoch);
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if (r->>'t') = any (append_only) then
      insert into sync_rows (code_hash, t, k, d, u, dev)
        values (g.code_hash, r->>'t', r->>'k', r->'d', (r->>'u')::timestamptz, p_device)
        on conflict (code_hash, t, k) do nothing;
    else
      insert into sync_rows (code_hash, t, k, d, u, dev)
        values (g.code_hash, r->>'t', r->>'k', r->'d', (r->>'u')::timestamptz, p_device)
        on conflict (code_hash, t, k) do update
          set d = excluded.d, u = excluded.u, dev = excluded.dev, seq = nextval('sync_seq')
          where sync_rows.u <= excluded.u;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'epoch', g.epoch);
end $$;

-- p_all = true: also return this device's own rows (used for the first full download after joining)
create or replace function sync_pull(p_code text, p_device text, p_epoch int, p_since bigint, p_limit int, p_all boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups; out jsonb; last_seq bigint;
begin
  g := sync_guard(p_code, p_device, p_epoch);
  select coalesce(jsonb_agg(jsonb_build_object('t', t, 'k', k, 'd', d, 'u', u, 's', seq) order by seq), '[]'::jsonb), coalesce(max(seq), p_since)
    into out, last_seq
    from (select * from sync_rows where code_hash = g.code_hash and seq > p_since and (p_all or dev <> p_device)
          order by seq limit greatest(1, least(coalesce(p_limit, 500), 1000))) x;
  return jsonb_build_object('rows', out, 'last', last_seq, 'epoch', g.epoch);
end $$;

-- ---------------------------------------------------------------- main device only
create or replace function sync_devices_list(p_code text, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups;
begin
  g := sync_guard(p_code, p_device, null, true);
  return coalesce((select jsonb_agg(jsonb_build_object('id', device_id, 'name', name, 'revoked', revoked, 'joined_at', joined_at, 'last_seen', last_seen) order by joined_at)
                   from sync_devices where code_hash = g.code_hash), '[]'::jsonb);
end $$;

-- disconnect one device: its next contact is refused and it wipes itself
create or replace function sync_revoke(p_code text, p_device text, p_target text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups;
begin
  g := sync_guard(p_code, p_device, null, true);
  if p_target = g.main_device then raise exception 'IS_MAIN'; end if;
  update sync_devices set revoked = true where code_hash = g.code_hash and device_id = p_target;
  return jsonb_build_object('ok', true);
end $$;

-- the main device reset / restored its data: server copy is emptied, every secondary must download again
create or replace function sync_new_epoch(p_code text, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups; e int;
begin
  g := sync_guard(p_code, p_device, null, true);
  delete from sync_rows where code_hash = g.code_hash;
  update sync_groups set epoch = epoch + 1 where code_hash = g.code_hash returning epoch into e;
  return jsonb_build_object('epoch', e);
end $$;

-- stop syncing for good: every secondary is refused (BAD_LINK_CODE) and wipes itself; the main device keeps its data
create or replace function sync_dissolve(p_code text, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g sync_groups;
begin
  g := sync_guard(p_code, p_device, null, true);
  delete from sync_groups where code_hash = g.code_hash;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function sync_create, sync_join, sync_push, sync_pull, sync_devices_list, sync_revoke, sync_new_epoch, sync_dissolve to anon, authenticated;
revoke execute on function sync_guard from anon, authenticated, public;
