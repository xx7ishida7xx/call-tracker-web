import { createAdminClient } from "@/lib/supabase/admin";

// 削除してから何日たったら、本当に消すか(それまでは「削除済み」から戻せる)
export const DELETED_LEAD_KEEP_DAYS = 30;

// 保存期間(30日)をすぎた削除済みリードを、本当に消す。通話・コメント・添付・アポ表は、リードと一緒に消える(DBの設定)。
// 添付ファイルの実体(Storage)は DB の削除では消えないので、ここで先に消す。
// 「削除済み」の画面を管理者が開いたときに呼ぶ(定期実行の仕組みは使っていない)。
export async function purgeExpiredDeletedLeads(actorId: string): Promise<number> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - DELETED_LEAD_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: expired } = await admin
    .from("leads")
    .select("id, company, phone")
    .not("deleted_at", "is", null)
    .lt("deleted_at", cutoff)
    .limit(100);
  let purged = 0;
  for (const l of (expired as { id: string; company: string | null; phone: string | null }[] | null) ?? []) {
    const { data: atts } = await admin.from("lead_attachments").select("file_path").eq("lead_id", l.id);
    const paths = ((atts as { file_path: string }[] | null) ?? []).map((a) => a.file_path).filter(Boolean);
    if (paths.length > 0) await admin.storage.from("lead-attachments").remove(paths);
    const [{ count: calls }, { count: comments }] = await Promise.all([
      admin.from("calls").select("id", { count: "exact", head: true }).eq("lead_id", l.id),
      admin.from("lead_comments").select("id", { count: "exact", head: true }).eq("lead_id", l.id),
    ]);
    const { error } = await admin.from("leads").delete().eq("id", l.id);
    if (error) continue;
    await admin.from("lead_deletion_log").insert({
      lead_id: l.id,
      action: "purge",
      company: l.company,
      phone: l.phone,
      actor: actorId,
      calls_count: calls ?? 0,
      comments_count: comments ?? 0,
      attachments_count: paths.length,
    });
    purged += 1;
  }
  return purged;
}
