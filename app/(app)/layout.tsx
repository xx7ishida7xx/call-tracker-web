import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth";
import { canManageMembers, nameFor, ROLE_LABEL } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/app/actions";
import Sidebar, { TopBarNav, type NavItem } from "./NavBar";
import RecallReminder from "./RecallReminder";
import SelfPasswordReset from "./SelfPasswordReset";
import UnreadMessagesWatcher from "./UnreadMessagesWatcher";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getCurrentProfile();
  if (!me) redirect("/login");

  const canManage = canManageMembers(me);
  const canImport = me.role === "admin" || me.role === "teamlead";

  // 自分宛の未読コメントの件数
  const showMessages = true;
  const supabase = await createClient();
  const { count: unreadCount } = await supabase
    .from("lead_comments")
    .select("id", { count: "exact", head: true })
    .eq("to_profile_id", me.id)
    .is("read_at", null);
  const unreadMessages = unreadCount ?? 0;

  // 「管理者メニュー」はオーナー・管理者だけに表示されるグループです。
  // スタッフ用の画面と管理者用の画面がサイドバー上でひと目で区別できるようにしています。
  const navItems: NavItem[] = [
    { href: "/leads", label: "リード一覧", icon: "building" },
    { href: "/goals", label: "目標・稼働日", icon: "target" },
    { href: "/calls", label: "コール履歴", icon: "phone" },
    { href: "/apo", label: "アポ表", icon: "doc" },
    ...(showMessages
      ? [{ href: "/messages", label: "自分宛のメッセージ", icon: "mail" as const, badge: unreadMessages }]
      : []),
    ...(canImport ? [{ href: "/import", label: "CSVインポート", icon: "upload" as const, group: "データ管理" }] : []),
    ...(canManage
      ? [
          { href: "/dashboard", label: "ダッシュボード", icon: "chart" as const, group: "管理者メニュー" },
          { href: "/members", label: "メンバー管理", icon: "users" as const, group: "管理者メニュー" },
          { href: "/php-check", label: "PHP判定", icon: "code" as const, group: "管理者メニュー" },
          { href: "/gbiz-check", label: "法人情報の補完", icon: "building" as const, group: "管理者メニュー" },
          { href: "/deleted-leads", label: "削除済みリード", icon: "trash" as const, group: "管理者メニュー" },
        ]
      : []),
  ];

  const roleLabel = me.is_owner ? "オーナー" : ROLE_LABEL[me.role];

  return (
    <div className="min-h-screen bg-orange-50 sm:flex">
      {/* デスクトップ：左側の縦型ナビゲーション（濃色） */}
      <aside className="hidden sm:sticky sm:top-0 sm:flex sm:h-screen sm:w-[17rem] sm:shrink-0 sm:flex-col sm:bg-slate-900">
        <div className="flex min-w-0 items-center gap-2 px-5 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/samurai-on.png"
            alt="サムライオン"
            className="h-9 w-9 shrink-0 rounded-lg bg-orange-500 object-cover shadow-sm"
          />
          <span className="flex min-w-0 flex-col leading-tight text-white">
            <span className="truncate text-base font-bold tracking-tight">SamuraiON</span>
            <span className="truncate text-base font-bold tracking-tight">コールトラッカー</span>
          </span>
        </div>

        <Sidebar items={navItems} />

        <div className="mt-auto flex flex-col gap-3 border-t border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2 text-[13.7px]">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-700 text-xs font-semibold text-white">
              {nameFor(me).slice(0, 1)}
            </span>
            <div className="flex min-w-0 flex-col leading-tight">
              <span className="truncate font-medium text-slate-100">{nameFor(me)}</span>
              <span className="text-slate-400">{roleLabel}</span>
            </div>
          </div>
          <SelfPasswordReset email={me.email} />
          <form action={signOut}>
            <button
              type="submit"
              className="w-full rounded-lg border border-slate-700 px-3 py-1.5 text-[13.7px] font-semibold text-slate-200 transition hover:border-orange-400 hover:text-orange-300"
            >
              ログアウト
            </button>
          </form>
        </div>
      </aside>

      {/* モバイル：上部バー（濃色） */}
      <header className="sticky top-0 z-10 flex flex-col bg-slate-900 sm:hidden">
        <div className="flex items-center gap-2 px-4 py-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/samurai-on.png"
            alt="サムライオン"
            className="h-8 w-8 shrink-0 rounded-lg bg-orange-500 object-cover shadow-sm"
          />
          <span className="shrink truncate text-sm font-bold tracking-tight text-white">SamuraiONコールトラッカー</span>
          <span className="ml-1 min-w-0 flex-1 truncate text-xs text-slate-400">
            {nameFor(me)}・{roleLabel}
          </span>
          <form action={signOut} className="ml-auto shrink-0">
            <button
              type="submit"
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-200"
            >
              ログアウト
            </button>
          </form>
        </div>
        <TopBarNav items={navItems} />
      </header>

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8">{children}</main>
      </div>

      <RecallReminder meId={me.id} />
      {showMessages && <UnreadMessagesWatcher meId={me.id} initialCount={unreadMessages} />}
    </div>
  );
}
