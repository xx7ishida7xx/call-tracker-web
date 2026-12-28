import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeJpPhone } from "@/lib/phone";

// 外部(SamuraiON のサーバー)から、資料請求などの問い合わせを、リードとして1件登録する受け口。
// 2026-12-28 石田さん「コールトラッカーにリストとしておきたい」「(電話番号は)必須にしないと営業出来ない」。
//
// 認証: ヘッダー x-inbound-secret が、環境変数 INBOUND_LEAD_SECRET と一致したときだけ受け付ける(ログイン不要)。
// 同じ電話番号のリードがすでにあるときは、新しく作らず、そのリードの custom.inbound に履歴を足す(二重登録しない)。
// 受け取る項目: company / contact_name / phone(必須)/ email / genre / subgenre / source / material / requested_at

type Body = Record<string, unknown>;

const LIMITS: Record<string, number> = {
  company: 200, contact_name: 100, phone: 40, email: 254, genre: 60, subgenre: 60, source: 40, material: 200, requested_at: 40,
};

function str(b: Body, k: string): string {
  const v = b[k];
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, LIMITS[k] ?? 200) : "";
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
  const entry = {
    source: str(body, "source") || "資料請求",
    material: str(body, "material"),
    contact_name: str(body, "contact_name"),
    email: str(body, "email"),
    requested_at: str(body, "requested_at") || new Date().toISOString(),
  };
  const supabase = createAdminClient();
  const { data: found, error: findErr } = await supabase.from("leads").select("id, custom").eq("phone", phone).limit(1);
  if (findErr) {
    return NextResponse.json({ ok: false, error: "lookup failed" }, { status: 500 });
  }
  if (found && found.length > 0) {
    const lead = found[0] as { id: string; custom: Record<string, unknown> | null };
    const custom = { ...(lead.custom ?? {}) };
    const hist = Array.isArray(custom.inbound) ? (custom.inbound as unknown[]) : [];
    custom.inbound = [...hist, entry].slice(-20);
    const { error } = await supabase.from("leads").update({ custom }).eq("id", lead.id);
    if (error) return NextResponse.json({ ok: false, error: "update failed" }, { status: 500 });
    return NextResponse.json({ ok: true, lead_id: lead.id, duplicate: true });
  }
  const row = {
    company: str(body, "company"),
    phone,
    email: entry.email,
    genre: str(body, "genre"),
    subgenre: str(body, "subgenre"),
    contact_name: entry.contact_name || null,
    status: "未着手",
    custom: { inbound: [entry] },
  };
  const { data, error } = await supabase.from("leads").insert(row).select("id").single();
  if (error || !data) return NextResponse.json({ ok: false, error: "insert failed" }, { status: 500 });
  return NextResponse.json({ ok: true, lead_id: (data as { id: string }).id, duplicate: false });
}
