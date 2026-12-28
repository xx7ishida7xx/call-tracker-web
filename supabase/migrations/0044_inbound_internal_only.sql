-- ============================================================================
-- 当社専用のリード(internal_only)。2026-12-28 石田さん。
-- LP(資料請求・無料診断)から入るリードは、当社(ミライアゴーゴー)が広告で集めるもので、架電は当社の社員だけ。
-- 販売店(ゲスト: guest_admin / guest_member)には、どの設定(全リード閲覧・同じ会社の閲覧)でも見せない。
-- 当社の社員(admin / teamlead / staff と、オーナー)は、担当者が決まっていなくても全員が見られる(石田さん 20:37「おすすめで」)。
-- ポリシーは「どれか1つ通れば見える」ので、ゲストに通る道(leads_select の全リード閲覧・can_view_lead、leads_select_same_org)に
-- 「internal_only ではない」を足し、社員用の道を別に足す。calls / lead_attachments は、leads の閲覧の決まりを通して守られる。
-- ============================================================================

alter table public.leads add column if not exists internal_only boolean not null default false;
comment on column public.leads.internal_only is '当社専用のリード(LPの資料請求・無料診断など)。販売店のアカウントには見せない';

create or replace function public.current_is_internal() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('admin', 'teamlead', 'staff') or coalesce(is_owner, false) from public.profiles where id = auth.uid()), false);
$$;

drop policy if exists leads_select on public.leads;
create policy leads_select on public.leads for select
  using (
    (select public.current_role()) = 'admin'
    or (internal_only and (select public.current_is_internal()) and status <> 'アポ禁')
    or (not internal_only and (select public.current_can_view_all_leads()) and status <> 'アポ禁')
    or (not internal_only and public.can_view_lead(assigned_to) and status <> 'アポ禁')
  );

drop policy if exists leads_update on public.leads;
create policy leads_update on public.leads for update
  using (
    (select public.current_role()) = 'admin'
    or (internal_only and (select public.current_is_internal()) and status <> 'アポ禁')
    or (not internal_only and (select public.current_can_view_all_leads()) and status <> 'アポ禁')
    or (not internal_only and public.can_view_lead(assigned_to) and status <> 'アポ禁')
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
    not internal_only
    and (select public.current_is_guest_role())
    and (select public.current_org_name()) is not null
    and status <> 'アポ禁'
    and assigned_to in (
      select p.id from public.profiles p
      where btrim(p.org_name) = (select public.current_org_name())
    )
  );

-- 社員は、当社専用のリードのコール履歴・添付を、担当者でなくても見て、記録できる
drop policy if exists calls_select_internal on public.calls;
create policy calls_select_internal on public.calls for select
  using ((select public.current_is_internal()) and exists (select 1 from public.leads l where l.id = lead_id and l.internal_only and l.status <> 'アポ禁'));
drop policy if exists calls_insert_internal on public.calls;
create policy calls_insert_internal on public.calls for insert
  with check ((select public.current_is_internal()) and exists (select 1 from public.leads l where l.id = lead_id and l.internal_only and l.status <> 'アポ禁'));
drop policy if exists lead_attachments_select_internal on public.lead_attachments;
create policy lead_attachments_select_internal on public.lead_attachments for select
  using ((select public.current_is_internal()) and exists (select 1 from public.leads l where l.id = lead_id and l.internal_only));
drop policy if exists lead_attachments_insert_internal on public.lead_attachments;
create policy lead_attachments_insert_internal on public.lead_attachments for insert
  with check ((select public.current_is_internal()) and exists (select 1 from public.leads l where l.id = lead_id and l.internal_only));

create index if not exists leads_internal_only_idx on public.leads(internal_only) where internal_only;
