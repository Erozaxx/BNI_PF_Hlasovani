/**
 * Test iter-053: moderátor mění pořadí členů (právo `members.reorder`). Bez DB
 * a bez sítě: katalog, `permissionsFor`, statické kontroly zdrojů (route, blok
 * Pořadí členů, stránka, menu, nápověda, hook).
 *
 * Spuštění: npx tsx scripts/test-iter-053-poradi.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_DELEGABLE_MARKER,
  ATTENDANCE_MANAGER_PERMISSIONS,
  DEFAULT_FUNCTION_PERMISSIONS,
  DELEGABLE_PERMISSIONS,
  MODERATOR_ROLE_PERMISSIONS,
  NON_DELEGABLE,
  PERMISSIONS,
  permissionsFor,
  type Permission,
} from "../lib/auth/permissions";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const DASH = String.fromCharCode(0x2014);
const P: Permission = "members.reorder";

let n = 0;
function t(name: string, fn: () => void) {
  fn();
  n += 1;
  console.log(`ok ${n}. ${name}`);
}

const perms = (o: {
  authMethod?: "password" | "magic-link";
  managementRole?: "admin" | "moderator" | null;
  functions?: { name: string; permissions: string[] | null }[];
  attendanceManager?: boolean;
}) =>
  permissionsFor({
    authMethod: (o.authMethod ?? "password") as never,
    managementRole: o.managementRole ?? null,
    functions: o.functions ?? [],
    attendanceManager: o.attendanceManager ?? false,
  });

const ROUTE = "app/api/members/reorder/route.ts";
const ORDER_LIST = "app/(app)/admin/members/MemberOrderList.tsx";
const HOOK = "app/(app)/admin/members/useMemberReorder.ts";
const PAGE = "app/(app)/admin/members/page.tsx";

// ── 1. Katalog ───────────────────────────────────────────────
t("1. katalog: právo je v PERMISSIONS (34), delegovatelné, v sadě moderátora a výchozí sadě funkce, ne u Správce docházky", () => {
  assert.equal(PERMISSIONS.length, 35); // iter-054: +gifts.manage
  assert.ok(PERMISSIONS.includes(P));
  assert.ok(DELEGABLE_PERMISSIONS.includes(P));
  assert.ok(!NON_DELEGABLE.includes(P));
  assert.ok(MODERATOR_ROLE_PERMISSIONS.includes(P));
  assert.ok(DEFAULT_FUNCTION_PERMISSIONS.includes(P));
  assert.ok(!ATTENDANCE_MANAGER_PERMISSIONS.includes(P));
});

// ── 2. permissionsFor ────────────────────────────────────────
t("2. permissionsFor: moderátor heslem, admin, značka, funkce NULL a ruční seznam s právem ano; ostatní ne", () => {
  assert.ok(perms({ managementRole: "moderator" }).has(P), "moderátor heslem");
  assert.ok(!perms({ authMethod: "magic-link", managementRole: "moderator" }).has(P), "moderátor odkazem");
  assert.ok(!perms({}).has(P), "běžný člen heslem");
  assert.ok(perms({ managementRole: "admin" }).has(P), "admin");
  assert.ok(perms({ functions: [{ name: "Prezident", permissions: [ADMIN_DELEGABLE_MARKER] }] }).has(P), "značka");
  assert.ok(perms({ functions: [{ name: "Člen výboru", permissions: null }] }).has(P), "funkce NULL bez role");
  assert.ok(!perms({ functions: [{ name: "Ruční", permissions: ["guests.manage"] }] }).has(P), "ruční seznam bez práva");
  assert.ok(perms({ functions: [{ name: "Ruční", permissions: ["members.reorder"] }] }).has(P), "ruční seznam s právem");
  assert.ok(!perms({ authMethod: "magic-link", attendanceManager: true }).has(P), "Správce docházky odkazem");
  // úzké právo nic dalšího nepřidá
  const only = perms({ functions: [{ name: "Ruční", permissions: ["members.reorder"] }] });
  assert.deepEqual([...only], ["members.reorder"]);
});

// ── 3. Route ─────────────────────────────────────────────────
t("3. route: Origin < session < canAny(manage, reorder) < req.json(), 401 a 403, duplicity, množina id, bez getMemberCount", () => {
  const code = strip(read(ROUTE));
  const origin = code.indexOf("isSameOrigin(");
  const session = code.indexOf("await getSession()");
  const any = code.indexOf('canAny(session, ["members.manage", "members.reorder"])');
  const body = code.indexOf("req.json()");
  assert.ok(origin > 0 && origin < session && session < any && any < body, "pořadí kontrol");
  assert.ok(/!session\.memberId\)\s*return err\(401/.test(code), "401 bez session");
  assert.equal((code.match(/err\(403, NO_PERMISSION_MESSAGE\)/g) ?? []).length, 2, "403 za Origin i za právo");
  assert.ok(!/managementRole|isManagement/.test(code), "žádná ruční kontrola role");
  assert.ok(!code.includes("requirePermissionForRoute"), "guard je canAny, ne AND");
  assert.ok(code.includes("new Set(orderedIds).size !== orderedIds.length"), "duplicity");
  assert.ok(code.includes("getMemberIds()") && code.includes("ids.has(id)"), "množina id");
  assert.ok(code.includes("orderedIds.length !== ids.size"), "velikost");
  assert.ok(code.includes('"orderedIds must contain every member exactly once"'), "hláška beze změny");
  assert.ok(code.indexOf("ids.has(id)") < code.indexOf("reorderMembers("), "kontrola před zápisem");
  assert.ok(!code.includes("getMemberCount"));
  const q = strip(read("lib/db/queries/members.ts"));
  assert.ok(q.includes("export async function getMemberIds(") && !q.includes("getMemberCount"));
  const ids = q.slice(q.indexOf("export async function getMemberIds("), q.indexOf("export async function reorderMembers("));
  assert.ok(!ids.includes(".where("), "getMemberIds vrací všechny členy včetně neaktivních");
});

// ── 4. Blok Pořadí členů ─────────────────────────────────────
t("4. MemberOrderList a MemberOrderRow: pět polí, bez e-mailu, firmy, oboru, detailu člena a pohovorů", () => {
  const list = read(ORDER_LIST);
  for (const bad of ["email", "company", "obor", "/admin/members/", "interview", "medical", "passwordHash"]) {
    assert.ok(!list.toLowerCase().includes(bad.toLowerCase()), bad);
  }
  const iface = /interface MemberOrderRow \{([\s\S]*?)\n\}/.exec(list);
  assert.ok(iface, "chybí MemberOrderRow");
  const fields = [...strip(iface[1]).matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]);
  assert.deepEqual(fields, ["id", "name", "functionName", "roleLabel", "isInactive"]);
  assert.ok(list.includes('id="poradi"') && list.includes("scroll-mt-4"));
  assert.ok(list.includes('id="members-order-dnd"') && !list.includes('id="members-dnd"'));
  assert.ok(list.includes("Pořadí členů"));
  assert.ok(list.includes("Pořadí přetažením za ≡. Platí pro sekci Členové a pro export seznamu u schůzky."));
  assert.ok(list.includes("h-11 w-11"), "táhlo 44 px");
  assert.ok(list.includes("useMemberReorder(rows)"));
  assert.ok(!list.includes("<Link") && !list.includes("next/link"), "žádný odkaz");
});

// ── 5. Stránka ───────────────────────────────────────────────
t("5. page.tsx: anyOf s members.reorder, orderRows jen pod právem a bez citlivých polí, kotva, plná větev beze změny", () => {
  const page = read(PAGE);
  assert.ok(page.includes('anyOf: ["members.manage", "access.password_reset", "members.medical", "members.company", "members.reorder"]'));
  assert.ok(page.includes('const showOrder = can(session, "members.reorder")'));
  const i = page.indexOf("const orderRows");
  assert.ok(i > 0);
  const block = page.slice(i, page.indexOf(": [];", i));
  assert.ok(block.startsWith("const orderRows = showOrder"));
  for (const bad of ["m.email", "hasEmail", "passwordHash", "company", "obor", "medical"]) {
    assert.ok(!block.includes(bad), bad);
  }
  for (const ok of ["id: m.id", "name: m.name", "functionName:", "roleLabel:", "isInactive:"]) {
    assert.ok(block.includes(ok), ok);
  }
  assert.ok(/\{showOrder && <MemberOrderList rows=\{orderRows\} \/>\}/.test(page));
  assert.ok(page.indexOf("<MemberOrderList") > page.indexOf("<MemberCompanyList"), "blok poslední");
  assert.ok(/\{showPasswords && \(showCompany \|\| showOrder\) && \(/.test(page), "řádek kotev");
  assert.ok(/\{showOrder && \(\s*<a href="#poradi"/.test(page), "kotva #poradi");
  assert.ok(page.includes('{!showPasswords && <h1 className="text-2xl font-bold text-text-main">Členové</h1>}'));
  // plná větev s members.manage dál SortableMemberList
  const full = page.slice(page.indexOf('if (!can(session, "members.manage"))'));
  assert.ok(full.includes("<SortableMemberList"));
  assert.ok(page.indexOf("<MemberOrderList") < page.indexOf("<SortableMemberList"), "blok jen v zúžené větvi");
});

// ── 6. Menu a nápověda ───────────────────────────────────────
t("6. menu, nápověda pro vedení a pro admina čtou nové právo", () => {
  const layout = read("app/(app)/layout.tsx");
  assert.ok(layout.includes('can(session, "members.reorder")'));
  assert.ok(!read("components/layout/MobileNav.tsx").includes("members.reorder"));
  assert.ok(read("app/(app)/help/page.tsx").includes('showOrderHelp={can(session, "members.reorder") && !can(session, "members.manage")}'));
  const helpPage = read("components/help/HelpPage.tsx");
  assert.ok(helpPage.includes("order={showOrderHelp}"));
  assert.ok(/showCompanyHelp \|\| showOrderHelp \|\| semaforHelp/.test(helpPage), "záložka Pro vedení");
  const mod = read("components/help/sections/ModeratorHelp.tsx");
  assert.ok(/\{order && \(\s*<HelpSection\s+title="Pořadí členů"/.test(mod));
  const section = /title="Pořadí členů"[\s\S]*?\/>/.exec(mod)![0];
  assert.ok(section.includes("pro sekci Členové a pro export seznamu u schůzky"));
  assert.ok(!section.includes("seznamy členů v aplikaci"));
  assert.ok(!section.includes(DASH) && !/iter-0/.test(section));
  const a = mod.indexOf("Z údajů členů mohou upravit jen firmu a obor a měnit pořadí členů.");
  assert.ok(a > 0 && a < mod.indexOf("Z hesel mohou jen"));
  assert.ok(mod.includes("seznam Hesla členů, blok Firma a obor a blok Pořadí členů."));
  assert.ok(read("components/help/sections/AdminHelp.tsx").includes("Pořadí členů mohou měnit i moderátor a Člen výboru, v menu Členové v bloku Pořadí členů."));
});

// ── 7. Hook ──────────────────────────────────────────────────
t("7. useMemberReorder: senzory, celá permutace na /api/members/reorder, rollback při chybě, refresh po úspěchu; oba seznamy ho používají", () => {
  const hook = strip(read(HOOK));
  assert.ok(read(HOOK).startsWith('"use client";'));
  assert.ok(hook.includes("useSensor(PointerSensor, { activationConstraint: { distance: 5 } })"));
  assert.ok(hook.includes("useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })"));
  assert.ok(hook.includes('fetch("/api/members/reorder"'));
  assert.ok(hook.includes("JSON.stringify({ orderedIds: reordered.map((m) => m.id) })"));
  assert.ok(hook.includes("arrayMove(items, oldIndex, newIndex)"));
  assert.ok(/if \(!res\.ok\)/.test(hook));
  const katch = hook.slice(hook.indexOf("} catch {"));
  assert.ok(katch.includes("setItems(previous)"), "rollback");
  assert.ok(hook.indexOf("router.refresh()") < hook.indexOf("} catch {"), "refresh jen po úspěchu");
  assert.ok(hook.includes('"Pořadí členů uloženo."') && hook.includes('"Nepodařilo se uložit pořadí."'));
  const sortable = read("app/(app)/admin/members/SortableMemberList.tsx");
  assert.ok(sortable.includes("useMemberReorder(members)"));
  assert.ok(sortable.includes('id="members-dnd"') && sortable.includes("Upravit ›"));
});

// ── 8. Texty ─────────────────────────────────────────────────
t("8. nové soubory bez em dash a s diakritikou", () => {
  for (const f of [ORDER_LIST, HOOK, "scripts/test-iter-053-poradi.ts"]) {
    assert.ok(!read(f).includes(DASH), f);
  }
  for (const bad of ["Poradi", "clenu", "Clenove", "Nepodarilo", "Neaktivni"]) {
    assert.ok(!read(ORDER_LIST).includes(bad), bad);
  }
});

console.log(`\n${n} testů prošlo`);
