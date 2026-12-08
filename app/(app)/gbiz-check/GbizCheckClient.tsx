"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { cardCls, btnPrimaryCls, btnSecondaryCls, sectionTitleCls, errorCls } from "@/lib/ui";
import { GBIZ_STATUSES } from "@/lib/gbizCheck";
import { runGbizBatch, getGbizOverview, type GbizOverview } from "./actions";

export default function GbizCheckClient({ overview: initial, tokenSet }: { overview: GbizOverview; tokenSet: boolean }) {
  const [overview, setOverview] = useState(initial);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [target, setTarget] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const stopRef = useRef(false);

  async function run(mode: "unchecked" | "failed" | "notfound") {
    stopRef.current = false;
    setRunning(true);
    setError("");
    setMessage("");
    setDone(0);
    setTarget(mode === "unchecked" ? overview.unchecked : mode === "failed" ? (overview.byStatus["取得失敗"] ?? 0) : (overview.byStatus["見つからず"] ?? 0));
    let cursor: string | null = null;
    let total = 0;
    let fails = 0;
    try {
      while (!stopRef.current) {
        let r;
        try {
          r = await runGbizBatch(mode, cursor);
          fails = 0;
        } catch (e) {
          fails++;
          if (fails >= 3) throw e;
          continue;
        }
        total += r.processed;
        cursor = r.cursor;
        setDone(total);
        if (r.processed === 0 || r.remaining === 0) break;
      }
      setMessage(stopRef.current ? `停止しました（${total}件を調べました）` : `完了しました（${total}件を調べました）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "エラーが発生しました");
    } finally {
      setRunning(false);
      try {
        setOverview(await getGbizOverview());
      } catch {
        /* 無視 */
      }
    }
  }

  const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-xl font-bold">法人情報の補完</h1>
      <div className={`${cardCls} space-y-3 p-4 text-sm`}>
        <p>
          リードの会社名・都道府県・住所から、国の法人情報（Gビズインフォ。経済産業省）を探し、<b>法人番号・代表者・ホームページ・所在地</b>を補完します。
        </p>
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li>会社名と所在地（市区町村）の<b>両方が合う法人が1件に決まるときだけ</b>補完します。複数あるとき・見つからないときは、何も入れません。</li>
          <li>すでに入っている値は<b>上書きしません</b>（空の欄だけ埋めます）。住所が違うときは、メモに残します。</li>
          <li>会社名に「株式会社」などがないもの（個人店・屋号）は、法人番号がないため調べません（「対象外」）。</li>
          <li>実行中は、このページを開いたままにしてください（閉じると止まります。続きからやり直せます）。15件ずつ、同時に3件まで調べます。</li>
          <li>情報の出典は、Gビズインフォです。正確さ・最新さは保証されないため、営業の前に、気になる点は確認してください。</li>
        </ul>
        {!tokenSet && <p className={errorCls}>GBIZ_API_TOKEN が設定されていません。Vercelの環境変数に追加してから、再デプロイしてください。</p>}
      </div>

      <div className={`${cardCls} space-y-3 p-4`}>
        <h2 className={sectionTitleCls}>現在の状況</h2>
        <div className="text-sm">
          リード全体 {overview.total.toLocaleString()}件 ／ 未確認 <b>{overview.unchecked.toLocaleString()}件</b>
        </div>
        <div className="flex flex-wrap gap-2">
          {GBIZ_STATUSES.map((s) => (
            <span key={s} className="rounded-full bg-slate-100 px-3 py-1 text-[13.7px] font-medium text-slate-700">
              {s} {(overview.byStatus[s] ?? 0).toLocaleString()}
            </span>
          ))}
        </div>
        <div className="text-sm">
          <Link href="/leads" className="text-orange-700 underline">
            リード一覧に戻る
          </Link>
        </div>
      </div>

      <div className={`${cardCls} space-y-3 p-4`}>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnPrimaryCls} disabled={running || !tokenSet || overview.unchecked === 0} onClick={() => run("unchecked")}>
            未確認を補完する
          </button>
          <button type="button" className={btnSecondaryCls} disabled={running || !tokenSet || (overview.byStatus["取得失敗"] ?? 0) === 0} onClick={() => run("failed")}>
            取得失敗だけやり直す
          </button>
          <button type="button" className={btnSecondaryCls} disabled={running || !tokenSet || (overview.byStatus["見つからず"] ?? 0) === 0} onClick={() => run("notfound")}>
            見つからずだけやり直す
          </button>
          {running && (
            <button type="button" className={btnSecondaryCls} onClick={() => (stopRef.current = true)}>
              停止
            </button>
          )}
        </div>
        {(running || done > 0) && (
          <div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-orange-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1 text-[13.7px] text-slate-600">
              {done.toLocaleString()} / {target.toLocaleString()}件 {running && "（実行中…）"}
            </div>
          </div>
        )}
        {message && <div className="text-sm text-emerald-700">{message}</div>}
        {error && <div className={errorCls}>{error}</div>}
      </div>
    </div>
  );
}
