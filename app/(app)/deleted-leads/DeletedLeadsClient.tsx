"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { restoreLead } from "@/app/actions";
import { formatDateTime } from "@/lib/format";
import { btnSecondarySmCls, cardCls, errorCls } from "@/lib/ui";

export type DeletedLeadRow = {
  id: string;
  company: string | null;
  phone: string | null;
  status: string;
  deleted_at: string;
  deleted_by_name: string | null;
  calls_count: number;
  comments_count: number;
  attachments_count: number;
};

function daysLeft(deletedAt: string, keepDays: number): number {
  const end = new Date(deletedAt).getTime() + keepDays * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((end - Date.now()) / (24 * 60 * 60 * 1000)));
}

export default function DeletedLeadsClient({ rows, keepDays }: { rows: DeletedLeadRow[]; keepDays: number }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function onRestore(id: string) {
    setError(null);
    setBusyId(id);
    startTransition(async () => {
      try {
        await restoreLead(id);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "戻せませんでした。");
      } finally {
        setBusyId(null);
      }
    });
  }

  if (rows.length === 0) {
    return <div className={`${cardCls} p-5 text-base text-slate-500`}>削除済みのリードはありません。</div>;
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <p className={errorCls}>{error}</p>}
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full min-w-[760px] text-left text-base">
          <thead className="border-b border-slate-200 text-[13.7px] text-slate-500">
            <tr>
              <th className="px-4 py-3 font-semibold">会社名</th>
              <th className="px-4 py-3 font-semibold">電話番号</th>
              <th className="px-4 py-3 font-semibold">削除した人・日時</th>
              <th className="px-4 py-3 font-semibold">一緒に消えている内容</th>
              <th className="px-4 py-3 font-semibold">残り</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-3 font-medium text-slate-900">{r.company || "（会社名未登録）"}</td>
                <td className="px-4 py-3 text-slate-700">{r.phone || "—"}</td>
                <td className="px-4 py-3 text-slate-700">
                  {r.deleted_by_name || "—"}
                  <div className="text-[13.7px] text-slate-400">{formatDateTime(r.deleted_at)}</div>
                </td>
                <td className="px-4 py-3 text-slate-700">
                  通話 {r.calls_count}・コメント {r.comments_count}・添付 {r.attachments_count}
                </td>
                <td className="px-4 py-3 text-slate-700">あと{daysLeft(r.deleted_at, keepDays)}日</td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => onRestore(r.id)}
                    disabled={isPending}
                    className={btnSecondarySmCls}
                  >
                    {busyId === r.id ? "戻しています…" : "元に戻す"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
