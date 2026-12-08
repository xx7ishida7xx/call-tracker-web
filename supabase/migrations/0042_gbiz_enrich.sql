-- ============================================================================
-- call-tracker: 法人情報の補完(Gビズインフォ。経済産業省の法人情報API)
--   リードの会社名・都道府県・住所から法人を探し、法人番号・代表者・所在地・HPを補完する。
--   入っている値は上書きしない(空の欄だけ埋める)。同名の法人が複数あるときは、何も入れない。
--   出典: Gビズインフォ(https://info.gbiz.go.jp/)
-- ============================================================================
alter table public.leads
  add column if not exists corporate_number text not null default '',
  add column if not exists gbiz_status text not null default '',
  add column if not exists gbiz_location text not null default '',
  add column if not exists gbiz_note text not null default '',
  add column if not exists gbiz_checked_at timestamptz;

comment on column public.leads.corporate_number is '法人番号(13けた)。Gビズインフォで一致したときだけ入る';
comment on column public.leads.gbiz_status is '一致 / 候補複数 / 見つからず / 対象外(個人店など) / 取得失敗。空は未確認';
comment on column public.leads.gbiz_location is 'Gビズインフォの本社所在地(参考。リードの住所とは別に持つ)';
comment on column public.leads.gbiz_note is '補完の結果のメモ(補完した項目、住所が違うときの注意など)';

create index if not exists leads_gbiz_checked_idx on public.leads(gbiz_checked_at);
