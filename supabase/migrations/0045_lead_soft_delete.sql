-- ============================================================================
-- リードを消す機能(戻せる削除 30日)。2026-12-29 石田さん「リードを消す機能も足したいね」
--
-- ・消せるのは、オーナーと管理者だけ。
-- ・消すと leads.deleted_at が入り、一覧・検索・ダッシュボード・アポ表・コール履歴などから外れる
--   (行レベルのルールで、管理者にも見えなくする。画面側のコードを直さなくても全画面から外れる)。
-- ・30日のあいだは「削除済み」の画面から戻せる。30日をすぎたものは、削除済みの画面を開いたときに本当に消す
--   (通話・コメント・添付・アポ表も一緒に消える。添付ファイルの実体もアプリ側で消す)。
-- ・誰がいつ消した/戻した/完全に消したかを lead_deletion_log に残す。
-- ============================================================================

alter table public.leads add column if not exists deleted_at timestamptz;
alter table public.leads add column if not exists deleted_by uuid references public.profiles(id) on delete set null;
comment on column public.leads.deleted_at is '削除した日時。入っているリードは、どの画面にも出ない(30日のあいだ「削除済み」から戻せる)';
create index if not exists leads_deleted_at_idx on public.leads(deleted_at) where deleted_at is not null;

-- 消せる人: オーナー・管理者
create or replace function public.can_delete_leads() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' or coalesce(is_owner, false) from public.profiles where id = auth.uid()), false);
$$;

-- 削除済みのリードのID一覧(コール履歴で、管理者にも削除済みのリードの通話を見せないために使う)
create or replace function public.deleted_lead_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.leads where deleted_at is not null;
$$;

-- 削除の記録
create table if not exists public.lead_deletion_log (
  id bigint generated always as identity primary key,
  lead_id uuid not null,
  action text not null check (action in ('delete', 'restore', 'purge')),
  company text,
  phone text,
  actor uuid references public.profiles(id) on delete set null,
  calls_count integer,
  comments_count integer,
  attachments_count integer,
  created_at timestamptz not null default now()
);
alter table public.lead_deletion_log enable row level security;
drop policy if exists lead_deletion_log_select on public.lead_deletion_log;
create policy lead_deletion_log_select on public.lead_deletion_log for select using ((select public.can_delete_leads()));

-- deleted_at / deleted_by は、下の関数(と、サーバーの管理用クライアント)以外からは変えられない
create or replace function public.guard_lead_deleted_columns() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.deleted_at is distinct from old.deleted_at or new.deleted_by is distinct from old.deleted_by)
     and coalesce(current_setting('app.lead_delete', true), '') <> '1'
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'リードの削除状態は、削除・復元の操作からしか変えられません。';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_lead_deleted_columns on public.leads;
create trigger guard_lead_deleted_columns before update on public.leads
  for each row execute function public.guard_lead_deleted_columns();

-- 削除する
create or replace function public.soft_delete_lead(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  l record;
  n_calls integer;
  n_comments integer;
  n_att integer;
begin
  if not public.can_delete_leads() then raise exception 'リードを削除できるのは、オーナーと管理者だけです。'; end if;
  select id, company, phone into l from public.leads where id = p_id and deleted_at is null;
  if not found then raise exception '対象のリードが見つかりません(すでに削除ずみの可能性があります)。'; end if;
  select count(*) into n_calls from public.calls where lead_id = p_id;
  select count(*) into n_comments from public.lead_comments where lead_id = p_id;
  select count(*) into n_att from public.lead_attachments where lead_id = p_id;
  perform set_config('app.lead_delete', '1', true);
  update public.leads set deleted_at = now(), deleted_by = auth.uid() where id = p_id;
  insert into public.lead_deletion_log (lead_id, action, company, phone, actor, calls_count, comments_count, attachments_count)
    values (p_id, 'delete', l.company, l.phone, auth.uid(), n_calls, n_comments, n_att);
end;
$$;

-- 戻す
create or replace function public.restore_lead(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  if not public.can_delete_leads() then raise exception 'リードを戻せるのは、オーナーと管理者だけです。'; end if;
  select id, company, phone into l from public.leads where id = p_id and deleted_at is not null;
  if not found then raise exception '削除済みのリードが見つかりません。'; end if;
  perform set_config('app.lead_delete', '1', true);
  update public.leads set deleted_at = null, deleted_by = null where id = p_id;
  insert into public.lead_deletion_log (lead_id, action, company, phone, actor)
    values (p_id, 'restore', l.company, l.phone, auth.uid());
end;
$$;

-- 削除済みの一覧(件数つき)
create or replace function public.list_deleted_leads()
returns table (
  id uuid, company text, phone text, status text, deleted_at timestamptz,
  deleted_by_name text, calls_count bigint, comments_count bigint, attachments_count bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_delete_leads() then raise exception '削除済みのリードを見られるのは、オーナーと管理者だけです。'; end if;
  return query
    select l.id, l.company, l.phone, l.status, l.deleted_at,
      coalesce(nullif(p.display_name, ''), nullif(p.name, ''), p.email, '(不明なメンバー)') as deleted_by_name,
      (select count(*) from public.calls c where c.lead_id = l.id),
      (select count(*) from public.lead_comments m where m.lead_id = l.id),
      (select count(*) from public.lead_attachments a where a.lead_id = l.id)
    from public.leads l
    left join public.profiles p on p.id = l.deleted_by
    where l.deleted_at is not null
    order by l.deleted_at desc;
end;
$$;

revoke execute on function public.deleted_lead_ids() from public, anon;
revoke execute on function public.can_delete_leads() from public, anon;
revoke execute on function public.soft_delete_lead(uuid) from public, anon;
revoke execute on function public.restore_lead(uuid) from public, anon;
revoke execute on function public.list_deleted_leads() from public, anon;
grant execute on function public.deleted_lead_ids() to authenticated;
grant execute on function public.can_delete_leads() to authenticated;
grant execute on function public.soft_delete_lead(uuid) to authenticated;
grant execute on function public.restore_lead(uuid) to authenticated;
grant execute on function public.list_deleted_leads() to authenticated;

-- ---------------------------------------------------------------------------
-- 閲覧・更新のルールに「削除済みではない」を足す(0044 の内容に deleted_at is null を足しただけ)
-- ---------------------------------------------------------------------------
drop policy if exists leads_select on public.leads;
create policy leads_select on public.leads for select
  using (
    deleted_at is null
    and (
      (select public.current_role()) = 'admin'
      or (internal_only and (select public.current_is_internal()) and status <> 'アポ禁')
      or (not internal_only and (select public.current_can_view_all_leads()) and status <> 'アポ禁')
      or (not internal_only and public.can_view_lead(assigned_to) and status <> 'アポ禁')
    )
  );

drop policy if exists leads_update on public.leads;
create policy leads_update on public.leads for update
  using (
    deleted_at is null
    and (
      (select public.current_role()) = 'admin'
      or (internal_only and (select public.current_is_internal()) and status <> 'アポ禁')
      or (not internal_only and (select public.current_can_view_all_leads()) and status <> 'アポ禁')
      or (not internal_only and public.can_view_lead(assigned_to) and status <> 'アポ禁')
    )
  )
  with check (
    (select public.current_role()) = 'admin'
    or (internal_only and (select public.current_is_internal()))
    or (not internal_only and (select public.current_can_view_all_leads()))
    or (not internal_only and public.can_view_lead(assigned_to))
  );

drop policy if exists leads_select_same_org on public.leads;
create policy leads_select_same_org on public.leads for select
  using (
    deleted_at is null
    and not internal_only
    and (select public.current_is_guest_role())
    and (select public.current_org_name()) is not null
    and status <> 'アポ禁'
    and assigned_to in (
      select p.id from public.profiles p
      where btrim(p.org_name) = (select public.current_org_name())
    )
  );

-- コール履歴: 管理者にも、削除済みのリードの通話は見せない(ダッシュボードなどの集計から外す)。
-- 管理者以外は、これまで通り「リードを見られる人だけ」(リード側で削除済みは見えないので、一緒に外れる)
drop policy if exists calls_select on public.calls;
create policy calls_select on public.calls for select
  using (
    (
      (select public.current_role()) = 'admin'
      and lead_id not in (select public.deleted_lead_ids())
    )
    or exists (
      select 1 from public.leads l
      where l.id = lead_id
        and public.can_view_lead(l.assigned_to)
        and l.status <> 'アポ禁'
    )
  );
