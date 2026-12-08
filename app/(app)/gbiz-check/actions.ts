"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth";
import { canManageMembers } from "@/lib/types";
import { checkLead, GBIZ_STATUSES } from "@/lib/gbizCheck";

const BATCH_SIZE = 15; // 1回の呼び出しで調べる件数
const CONCURRENCY = 3; // 同時に調べる件数(相手のAPIに負担をかけないため少なめ)

export type GbizBatchResult = { processed: number; remaining: number; cursor: string | null; summary: Record<string, number> };
export type GbizOverview = { total: number; unchecked: number; byStatus: Record<string, number> };

export async function getGbizOverview(): Promise<GbizOverview> {
  const me = await getCurrentProfile();
  if (!me || !canManageMembers(me)) throw new Error("この操作は管理者のみ可能です。");
  const supabase = await createClient();
  const count = async (f: (q: ReturnType<typeof base>) => unknown) => {
    const r = (await (f(base()) as PromiseLike<{ count: number | null }>));
    return r.count ?? 0;
  };
  function base() {
    return supabase.from("leads").select("id", { count: "exact", head: true });
  }
  const total = await count((q) => q);
  const unchecked = await count((q) => q.is("gbiz_checked_at", null));
  const byStatus: Record<string, number> = {};
  for (const s of GBIZ_STATUSES) byStatus[s] = await count((q) => q.eq("gbiz_status", s));
  return { total, unchecked, byStatus };
}

type Row = { id: string; company: string; pref: string; address: string; rep_name: string | null; url: string | null };

// まとめて補完する(管理者のみ)。
//   mode "unchecked" … まだ調べていないリードを順に
//   mode "failed"    … 「取得失敗」だけを、もう一度
//   mode "notfound"  … 「見つからず」だけを、もう一度(Gビズインフォの更新を待ってから)
export async function runGbizBatch(mode: "unchecked" | "failed" | "notfound", cursor: string | null): Promise<GbizBatchResult> {
  const me = await getCurrentProfile();
  if (!me || !canManageMembers(me)) throw new Error("この操作は管理者のみ可能です。");
  const token = process.env.GBIZ_API_TOKEN;
  if (!token) throw new Error("GBIZ_API_TOKEN が設定されていません。Vercelの環境変数に追加してください。");
  const supabase = await createClient();

  const after = mode === "unchecked" ? null : cursor;
  let q = supabase.from("leads").select("id,company,pref,address,rep_name,url").order("id").limit(BATCH_SIZE);
  if (mode === "unchecked") q = q.is("gbiz_checked_at", null);
  if (mode === "failed") q = q.eq("gbiz_status", "取得失敗");
  if (mode === "notfound") q = q.eq("gbiz_status", "見つからず");
  if (after) q = q.gt("id", after);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];

  const admin = createAdminClient();
  const summary: Record<string, number> = {};
  let i = 0;
  async function worker() {
    while (i < rows.length) {
      const row = rows[i++];
      const r = await checkLead(row, token as string);
      summary[r.status] = (summary[r.status] ?? 0) + 1;
      const patch: Record<string, unknown> = {
        gbiz_status: r.status, gbiz_note: r.note, gbiz_location: r.location, gbiz_checked_at: new Date().toISOString(),
        ...(r.status === "一致" ? { corporate_number: r.corporateNumber, ...r.fill } : {}),
      };
      await admin.from("leads").update(patch).eq("id", row.id);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));

  const last = rows.length ? rows[rows.length - 1].id : cursor;
  let remQ = supabase.from("leads").select("id", { count: "exact", head: true });
  if (mode === "unchecked") remQ = remQ.is("gbiz_checked_at", null);
  if (mode === "failed") remQ = remQ.eq("gbiz_status", "取得失敗");
  if (mode === "notfound") remQ = remQ.eq("gbiz_status", "見つからず");
  if (mode !== "unchecked" && last) remQ = remQ.gt("id", last);
  const { count } = await remQ;
  return { processed: rows.length, remaining: rows.length === 0 ? 0 : (count ?? 0), cursor: last, summary };
}
