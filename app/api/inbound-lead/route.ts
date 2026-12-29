import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeJpPhone } from "@/lib/phone";

// 外部(SamuraiON のサーバー)から、資料請求などの問い合わせを、リードとして1件登録する受け口。
// 2026-12-28 石田さん「コールトラッカーにリストとしておきたい」「(電話番号は)必須にしないと営業出来ない」。
//
// 認証: ヘッダー x-inbound-secret が、環境変数 INBOUND_LEAD_SECRET と一致したときだけ受け付ける(ログイン不要)。
// 作るリードは「当社専用」(internal_only。販売店のアカウントには見せない。2026-12-28 石田さん)。
// 同じ電話番号の「当社専用」リードがあるときは、新しく作らず、その custom.inbound に履歴を足す(二重登録しない)。
// 同じ電話番号でも、ふつうのリード(販売店の担当かもしれない)には足さない(問い合わせの中身が販売店に見えてしまうため)。
//   その場合は当社専用のリードを別に作り、custom.same_phone_leads に元のリードのIDを残す。
// 登録したら、当社の社員全員の「メッセージ」に、新しいリードのお知らせを入れる(石田さん 20:37)。
// 受け取る項目: company / contact_name / phone(必須)/ email / url(無料診断のホームページ)/ genre / subgenre / source / material / requested_at / tracking(広告の流入情報)

type Body = Record<string, unknown>;

const LIMITS: Record<string, number> = {
  company: 200, contact_name: 100, phone: 40, email: 254, genre: 60, subgenre: 60, source: 40, material: 200, requested_at: 40, url: 500,
};

function str(b: Body, k: string): string {
  const v = b[k];
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, LIMITS[k] ?? 200) : "";
}

const TRACK_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "yclid", "fbclid", "landing", "referrer"];

function tracking(b: Body): Record<string, string> {
  const t = b.tracking;
  const out: Record<string, string> = {};
  if (!t || typeof t !== "object" || Array.isArray(t)) return out;
  for (const k of TRACK_KEYS) {
    const v = (t as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) out[k] = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300);
  }
  return out;
}

function secretOk(given: string | null): boolean {
  const want = process.env.INBOUND_LEAD_SECRET ?? "";
  if (!want || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!secretOk(request.headers.get("x-inbound-secret"))) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  let body: Body;
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("bad");
    body = raw as Body;
  } catch {
    return NextResponse.json({ ok: false, error: "bad request" }, { status: 400 });
  }
  const phone = normalizeJpPhone(str(body, "phone"));
  if (!phone.replace(/\D/g, "")) {
    return NextResponse.json({ ok: false, error: "phone required" }, { status: 400 });
  }
  const entry: Record<string, unknown> = {
    source: str(body, "source") || "資料請求",
    material: str(body, "material"),
    contact_name: str(body, "contact_name"),
    email: str(body, "email"),
    url: str(body, "url"),
    requested_at: str(body, "requested_at") || new Date().toISOString(),
  };
  const track = tracking(body);
  if (Object.keys(track).length) entry.tracking = track;
  const supabase = createAdminClient();
  // 削除済み(deleted_at あり)のリードは、同じ電話番号でも「ないもの」として扱う。
  // 削除機能のSQL(0045)をまだ実行していない間は deleted_at の列が無いので、その場合は条件なしで探す
  let { data: found, error: findErr } = await supabase.from("leads").select("id, custom, internal_only").eq("phone", phone).is("deleted_at", null).limit(20);
  if (findErr) {
    ({ data: found, error: findErr } = await supabase.from("leads").select("id, custom, internal_only").eq("phone", phone).limit(20));
  }
  if (findErr) {
    return NextResponse.json({ ok: false, error: "lookup failed" }, { status: 500 });
  }
  const rows = (found ?? []) as { id: string; custom: Record<string, unknown> | null; internal_only: boolean }[];
  const mine = rows.find((r) => r.internal_only);
  const company = str(body, "company");
  if (mine) {
    const custom = { ...(mine.custom ?? {}) };
    const hist = Array.isArray(custom.inbound) ? (custom.inbound as unknown[]) : [];
    custom.inbound = [...hist, entry].slice(-20);
    const { error } = await supabase.from("leads").update({ custom }).eq("id", mine.id);
    if (error) return NextResponse.json({ ok: false, error: "update failed" }, { status: 500 });
    await notifyStaff(supabase, mine.id, `【リード】${entry.source}がありました(2回目以降): ${company || entry.contact_name || phone}`);
    return NextResponse.json({ ok: true, lead_id: mine.id, duplicate: true });
  }
  const custom: Record<string, unknown> = { inbound: [entry] };
  if (rows.length) custom.same_phone_leads = rows.map((r) => r.id);
  const row = {
    company,
    phone,
    email: entry.email as string,
    url: entry.url as string,
    genre: str(body, "genre"),
    subgenre: str(body, "subgenre"),
    contact_name: (entry.contact_name as string) || null,
    status: "未着手",
    internal_only: true,
    custom,
  };
  const { data, error } = await supabase.from("leads").insert(row).select("id").single();
  if (error || !data) return NextResponse.json({ ok: false, error: "insert failed" }, { status: 500 });
  const id = (data as { id: string }).id;
  await notifyStaff(supabase, id, `【新しいリード】${entry.source}: ${company || entry.contact_name || phone}`);
  return NextResponse.json({ ok: true, lead_id: id, duplicate: false });
}

// 当社の社員(admin / teamlead / staff・オーナー)全員の「メッセージ」に、お知らせを入れる。
// 画面左の未読の数字と、開いている画面の右下のお知らせ(UnreadMessagesWatcher)で気づける。失敗しても登録は成功のまま。
async function notifyStaff(supabase: ReturnType<typeof createAdminClient>, leadId: string, text: string) {
  try {
    const { data: staff } = await supabase.from("profiles").select("id, role, is_owner");
    const ids = ((staff ?? []) as { id: string; role: string; is_owner: boolean | null }[])
      .filter((p) => ["admin", "teamlead", "staff"].includes(p.role) || p.is_owner)
      .map((p) => p.id);
    if (!ids.length) return;
    await supabase.from("lead_comments").insert(ids.map((id) => ({ lead_id: leadId, author_id: null, to_profile_id: id, body: text.slice(0, 300) })));
  } catch {
    // お知らせに失敗しても、リードの登録は成功として返す
  }
}
