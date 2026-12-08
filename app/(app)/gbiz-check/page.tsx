import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth";
import { canManageMembers } from "@/lib/types";
import { getGbizOverview } from "./actions";
import GbizCheckClient from "./GbizCheckClient";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export default async function GbizCheckPage() {
  const me = await getCurrentProfile();
  if (!me) return null;
  if (!canManageMembers(me)) redirect("/leads");
  const overview = await getGbizOverview();
  return <GbizCheckClient overview={overview} tokenSet={!!process.env.GBIZ_API_TOKEN} />;
}
