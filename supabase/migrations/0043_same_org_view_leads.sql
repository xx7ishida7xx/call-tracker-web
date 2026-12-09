-- ============================================================================
-- 代理店（ゲスト）アカウント: 同じ会社（profiles.org_name が同じ）のメンバーが
-- 担当しているリードと、そのコール履歴を「閲覧」できるようにする。
--
-- ・既存のポリシー（can_view_lead など）は一切変更しない。ポリシーは「どれか1つ
--   通れば見える」仕組みなので、これを“追加”するだけで既存の権限はそのまま残る。
-- ・対象ロールは guest_admin / guest_member のみ（社内スタッフの見え方は変えない）。
-- ・アポ禁のリードは、これまで通り管理者以外には見せない。
-- ・閲覧のみ。編集・コール記録の追加は、これまで通り「自分の担当分」だけ。
-- ・リード1件ごとに判定すると遅くなる（過去にタイムアウトした）ため、
--   「同じ会社のメンバーID一覧」を1回だけ求めて照合する形にしている。
-- ============================================================================

create or replace function public.current_org_name() returns text
language sql stable security definer set search_path = public as $$
  select nullif(btrim(org_name), '') from public.profiles where id = auth.uid();
$$;

create or replace function public.current_is_guest_role() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('guest_admin', 'guest_member') from public.profiles where id = auth.uid()), false);
$$;

drop policy if exists leads_select_same_org on public.leads;
create policy leads_select_same_org on public.leads for select
  using (
    (select public.current_is_guest_role())
    and (select public.current_org_name()) is not null
    and status <> 'アポ禁'
    and assigned_to in (
      select p.id from public.profiles p
      where btrim(p.org_name) = (select public.current_org_name())
    )
  );

drop policy if exists calls_select_same_org on public.calls;
create policy calls_select_same_org on public.calls for select
  using (
    (select public.current_is_guest_role())
    and (select public.current_org_name()) is not null
    and exists (
      select 1 from public.leads l
      where l.id = lead_id
        and l.status <> 'アポ禁'
        and l.assigned_to in (
          select p.id from public.profiles p
          where btrim(p.org_name) = (select public.current_org_name())
        )
    )
  );
