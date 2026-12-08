// 法人情報の補完(Gビズインフォ REST API v2。経済産業省)。
//   仕様: https://api.info.gbiz.go.jp/hojin/swagger-ui/index.html?urls.primaryName=v2
//   GET /hojin/v2/hojin?name=…  ヘッダー X-hojinInfo-api-token(環境変数 GBIZ_API_TOKEN。コードには書かない)
//   出典表示: この情報を画面に出すときは「Gビズインフォ」と示す。
// 方針: 一致が1件に決まるときだけ補完する。入っている値は上書きしない。

export const GBIZ_STATUSES = ["一致", "候補複数", "見つからず", "対象外", "取得失敗"] as const;
export type GbizStatus = (typeof GBIZ_STATUSES)[number];

export type GbizHojin = {
  corporate_number?: string;
  name?: string;
  location?: string;
  representative_name?: string;
  company_url?: string;
  close_date?: string;
};

export type LeadForGbiz = { company: string; pref: string; address: string; rep_name: string | null; url: string | null };

export type GbizResult = {
  status: GbizStatus;
  corporateNumber: string;
  location: string;
  note: string;
  fill: { rep_name?: string; url?: string; address?: string };
};

const BASE = "https://api.info.gbiz.go.jp/hojin/v2/hojin";
// 法人の種類を表す語。これがない会社名(個人店・屋号)は、法人番号がないので調べない
const FORMS = ["株式会社", "有限会社", "合同会社", "合資会社", "合名会社", "一般社団法人", "一般財団法人", "医療法人", "社会福祉法人", "特定非営利活動法人", "学校法人"];

export function nfkc(s: string): string {
  return (s ?? "").normalize("NFKC").replace(/[\s　]+/g, "");
}

// 比べるための名前: 法人の種類の語・(株)などを取って、空白と記号をなくす
export function core(name: string): string {
  let s = nfkc(name);
  for (const f of FORMS) s = s.split(f).join("");
  s = s.replace(/\((株|有|合|名|資|医|社)\)/g, "").replace(/[・･\-‐ー]/g, "");
  return s;
}

export function hasCorpForm(name: string): boolean {
  const s = nfkc(name);
  return FORMS.some((f) => s.includes(f)) || /\((株|有|合)\)/.test(s);
}

// 住所から、市区町村までを取り出す(「東京都港区赤坂1-2-3」→「東京都港区」)
export function areaOf(pref: string, address: string): string {
  const a = nfkc(address);
  const p = nfkc(pref);
  const full = a.startsWith(p) ? a : p + a;
  const m = /^(北海道|.{2,3}[都府県])(.+?[市区町村])/.exec(full);
  return m ? m[1] + m[2] : p;
}

// 候補の中から、会社名と所在地の両方が合うものを選ぶ
export function pickMatches(lead: LeadForGbiz, hits: GbizHojin[]): GbizHojin[] {
  const want = core(lead.company);
  const area = areaOf(lead.pref, lead.address);
  return hits.filter((h) => !h.close_date && core(h.name ?? "") === want && nfkc(h.location ?? "").startsWith(area));
}

export function decide(lead: LeadForGbiz, hits: GbizHojin[]): GbizResult {
  const m = pickMatches(lead, hits);
  if (m.length === 0) return { status: "見つからず", corporateNumber: "", location: "", note: "会社名と所在地(市区町村)が合う法人は、見つかりませんでした。", fill: {} };
  if (m.length > 1) return { status: "候補複数", corporateNumber: "", location: "", note: `会社名と所在地が合う法人が${m.length}件あり、決められませんでした。`, fill: {} };
  const h = m[0];
  const fill: GbizResult["fill"] = {};
  const done: string[] = ["法人番号"];
  if (!lead.rep_name && h.representative_name) {
    fill.rep_name = h.representative_name;
    done.push("代表者");
  }
  if (!lead.url && h.company_url) {
    fill.url = h.company_url;
    done.push("ホームページ");
  }
  if (!lead.address && h.location) {
    fill.address = h.location;
    done.push("所在地");
  }
  let note = `補完: ${done.join("・")}。`;
  if (lead.address && h.location && nfkc(h.location).replace(/^.+?[都道府県]/, "") !== nfkc(lead.address).replace(/^.+?[都道府県]/, "")) {
    note += `リードの住所と、法人の本社所在地が違います(法人: ${h.location})。支店・移転の可能性があります。`;
  }
  return { status: "一致", corporateNumber: h.corporate_number ?? "", location: h.location ?? "", note, fill };
}

export async function searchHojin(name: string, token: string): Promise<GbizHojin[]> {
  const url = `${BASE}?name=${encodeURIComponent(name)}&limit=50`;
  const res = await fetch(url, { headers: { "X-hojinInfo-api-token": token, Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`gBizINFO HTTP ${res.status}`);
  const json = (await res.json()) as { "hojin-infos"?: GbizHojin[] };
  return json["hojin-infos"] ?? [];
}

export async function fetchDetail(corporateNumber: string, token: string): Promise<GbizHojin | null> {
  const res = await fetch(`${BASE}/${encodeURIComponent(corporateNumber)}`, { headers: { "X-hojinInfo-api-token": token, Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`gBizINFO HTTP ${res.status}`);
  const json = (await res.json()) as { "hojin-infos"?: GbizHojin[] };
  return json["hojin-infos"]?.[0] ?? null;
}

export async function checkLead(lead: LeadForGbiz, token: string): Promise<GbizResult> {
  if (!lead.company || !hasCorpForm(lead.company)) {
    return { status: "対象外", corporateNumber: "", location: "", note: "会社名に法人の種類(株式会社など)がないため、調べませんでした(個人店・屋号の可能性)。", fill: {} };
  }
  try {
    // 「株式会社」を除いた名前で検索する(部分一致。登録の表記ゆれで取りこぼさないため)
    const hits = await searchHojin(core(lead.company), token);
    const r = decide(lead, hits);
    // 検索の結果には代表者・HPが入らないことがあるため、一致したときは法人番号で詳細を取り、足りない分を補う
    if (r.status === "一致" && r.corporateNumber && ((!lead.rep_name && !r.fill.rep_name) || (!lead.url && !r.fill.url))) {
      try {
        const d = await fetchDetail(r.corporateNumber, token);
        const done: string[] = [];
        if (!lead.rep_name && !r.fill.rep_name && d?.representative_name) {
          r.fill.rep_name = d.representative_name;
          done.push("代表者");
        }
        if (!lead.url && !r.fill.url && d?.company_url) {
          r.fill.url = d.company_url;
          done.push("ホームページ");
        }
        if (done.length) r.note = r.note.replace(/^補完: ([^。]*)。/, (_m, g) => `補完: ${g}・${done.join("・")}。`);
        else if (!lead.rep_name && !r.fill.rep_name) r.note += d ? "法人の詳細に、代表者の登録がありませんでした。" : "法人の詳細が見つかりませんでした。";
      } catch (e) {
        // 詳細の取得に失敗しても、一致(法人番号)の結果は残す。失敗はメモに残す(あとで数えられるように)
        r.note += `法人の詳細の取得に失敗しました(${e instanceof Error ? e.message : "不明"})。`;
      }
    }
    return r;
  } catch (e) {
    return { status: "取得失敗", corporateNumber: "", location: "", note: e instanceof Error ? e.message : "取得に失敗しました", fill: {} };
  }
}
