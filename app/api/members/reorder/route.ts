import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { NO_PERMISSION_MESSAGE, canAny } from "@/lib/auth/permissions";
import { isSameOrigin } from "@/lib/auth/same-origin";
import { getMemberIds, reorderMembers } from "@/lib/db/queries/members";

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * POST /api/members/reorder
 *
 * Body: { orderedIds: string[] }: member IDs in the desired display order.
 * Persists display_order = index for each member (sequential UPDATEs, no
 * transaction, LL-003).
 *
 * Auth (iter-053, gate Q1 G1): nejdřív `Origin` stejného hostu (jinak 403),
 * pak session (bez ní 401) a právo `members.manage` NEBO `members.reorder`
 * (bez něj 403). Vše před čtením těla. Middleware hlídá jen existenci session.
 *
 * Úplnost (gate Q5 K1): seznam se porovná s množinou id všech členů z DB
 * (`getMemberIds`, včetně neaktivních), ne jen s jejich počtem. Neznámé id
 * nebo zastaralý seznam se stejným počtem vrátí 400 dřív, než se zapíše první
 * řádek.
 */
export async function POST(req: NextRequest) {
  if (
    !isSameOrigin({
      origin: req.headers.get("origin"),
      forwardedHost: req.headers.get("x-forwarded-host"),
      host: req.headers.get("host"),
    })
  ) {
    return err(403, NO_PERMISSION_MESSAGE);
  }

  const session = await getSession();
  if (!session.memberId) return err(401, NO_PERMISSION_MESSAGE);
  if (!canAny(session, ["members.manage", "members.reorder"])) {
    return err(403, NO_PERMISSION_MESSAGE);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err(400, "Invalid JSON body");
  }

  const orderedIds = (body as { orderedIds?: unknown })?.orderedIds;
  if (
    !Array.isArray(orderedIds) ||
    orderedIds.some((x) => typeof x !== "string" || x.length === 0)
  ) {
    return err(400, "orderedIds must be a non-empty array of strings");
  }

  // Guard against duplicate ids (would otherwise produce ambiguous ordering)
  if (new Set(orderedIds).size !== orderedIds.length) {
    return err(400, "orderedIds contains duplicates");
  }

  try {
    // Completeness guard (M-1, K1): the list must be exactly a permutation of
    // ALL member ids. A partial, stale or foreign list would leave rows with
    // their old display_order or fail mid-loop on a non-UUID id.
    const ids = new Set(await getMemberIds());
    if (orderedIds.length !== ids.size || !orderedIds.every((id) => ids.has(id))) {
      return err(400, "orderedIds must contain every member exactly once");
    }

    await reorderMembers(orderedIds as string[]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[members/reorder] error:", error);
    return err(500, "Failed to reorder members");
  }
}
