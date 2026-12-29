import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth";
import { canManageMembers } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";
import { DELETED_LEAD_KEEP_DAYS, purgeExpiredDeletedLeads } from "@/lib/deletedLeads";
import { cardCls, errorCls, sectionTitleCls } from "@/lib/ui";
import DeletedLeadsClient, { type DeletedLeadRow } from "./DeletedLeadsClient";

export const dynamic = "force-dynamic";

// 削除したリードの一覧(オーナー・管理者だけ)。30日のあいだは戻せる。30日をすぎたものは、この画面を開いたときに完全に消える
export default async function DeletedLeadsPage() {
  const me = await getCurrentProfile();
  if (!me) return null;
  if (!canManageMembers(me)) redirect("/leads");

  let purged = 0;
  let purgeError: string | null = null;
  try {
    purged = await purgeExpiredDeletedLeads(me.id);
  } catch (e) {
    purgeError = e instanceof Error ? e.message : "期限をすぎたリードの完全削除に失敗しました。";
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_deleted_leads");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">削除済みリード</h1>
        <p className="mt-1 text-base text-slate-500">
          削除してから{DELETED_LEAD_KEEP_DAYS}日のあいだは、ここから戻せます。{DELETED_LEAD_KEEP_DAYS}日たつと完全に消えて、戻せません。
        </p>
      </div>
      {purged > 0 && (
        <p className="text-[13.7px] text-slate-500">期限({DELETED_LEAD_KEEP_DAYS}日)をすぎた{purged}件を、完全に削除しました。</p>
      )}
      {purgeError && <p className={errorCls}>{purgeError}</p>}
      {error ? (
        <div className={`${cardCls} p-5`}>
          <h2 className={sectionTitleCls}>読み込めませんでした</h2>
          <p className={`mt-2 ${errorCls}`}>
            {error.message}
            （「0045_lead_soft_delete.sql」をまだ実行していない場合は、先に Supabase の SQL Editor で実行してください）
          </p>
        </div>
      ) : (
        <DeletedLeadsClient rows={(data as DeletedLeadRow[]) ?? []} keepDays={DELETED_LEAD_KEEP_DAYS} />
      )}
    </div>
  );
}
