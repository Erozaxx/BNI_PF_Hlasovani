/**
 * Test iter-051: úzké právo `members.company` (firma a obor člena). Bez DB a bez
 * sítě: katalog, `permissionsFor`, statické kontroly zdrojů. SQL část je v
 * `test-iter-051-sql.ts`.
 *
 * Spuštění: npx tsx scripts/test-iter-051-firma.ts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { normalizeCompanyText } from "../lib/members/company-text";
import { escapeXml } from "../lib/attendance/export-marks";
import {
  ADMIN_DELEGABLE_MARKER,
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
const P: Permission = "members.company";

let n = 0;
function t(name: string, fn: () => void) {
  fn();
  n += 1;
  console.log(`ok ${n}. ${name}`);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

/** Tělo exportované funkce od jejího začátku po další `\nexport `. */
function bodyOf(src: string, signature: string): string {
  const i = src.indexOf(signature);
  assert.ok(i >= 0, `chybí ${signature}`);
  const j = src.indexOf("\nexport ", i + signature.length);
  return src.slice(i, j === -1 ? undefined : j);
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

// ── 1. Katalog ───────────────────────────────────────────────
t("1. katalog: právo je v PERMISSIONS (34), v sadě moderátora, výchozí sadě funkce a delegovatelných, ne v NON_DELEGABLE", () => {
  assert.equal(PERMISSIONS.length, 35); // iter-053: +members.reorder, iter-054: +gifts.manage
  assert.ok(PERMISSIONS.includes(P));
  assert.ok(MODERATOR_ROLE_PERMISSIONS.includes(P));
  assert.ok(DEFAULT_FUNCTION_PERMISSIONS.includes(P));
  assert.ok(DELEGABLE_PERMISSIONS.includes(P));
  assert.ok(!NON_DELEGABLE.includes(P));
  assert.ok(read("lib/auth/permissions.ts").includes("ATTENDANCE_MANAGER_PERMISSIONS"));
  const att = /ATTENDANCE_MANAGER_PERMISSIONS[^=]*=\s*\[([\s\S]*?)\]/.exec(read("lib/auth/permissions.ts"));
  assert.ok(att && !att[1].includes("members.company"), "Správce docházky právo nemá");
});

// ── 2. permissionsFor ────────────────────────────────────────
t("2. permissionsFor: moderátor heslem, Člen výboru, P a admin ano; odkazem, běžný člen, cizí funkce, Správce docházky ne", () => {
  assert.ok(perms({ managementRole: "moderator" }).has(P), "moderátor heslem");
  assert.ok(!perms({ authMethod: "magic-link", managementRole: "moderator" }).has(P), "moderátor odkazem");
  assert.ok(perms({ functions: [{ name: "Člen výboru", permissions: null }] }).has(P), "Člen výboru");
  assert.ok(perms({ functions: [{ name: "Prezident", permissions: [ADMIN_DELEGABLE_MARKER] }] }).has(P), "Prezident");
  assert.ok(perms({ managementRole: "admin" }).has(P), "admin");
  assert.ok(!perms({}).has(P), "běžný člen heslem");
  assert.ok(!perms({ functions: [{ name: "Ruční", permissions: ["guests.manage"] }] }).has(P), "funkce jen s guests.manage");
  assert.ok(!perms({ authMethod: "magic-link", attendanceManager: true }).has(P), "Správce docházky odkazem");
  assert.ok(!perms({ attendanceManager: true }).has(P), "Správce docházky heslem bez role");
});

t("3. moderátor ani Člen výboru nemají members.manage, members.deactivate, members.delete, access.manage", () => {
  const banned = ["members.manage", "members.deactivate", "members.delete", "access.manage"] as const;
  const sets = [
    perms({ managementRole: "moderator" }),
    perms({ functions: [{ name: "Člen výboru", permissions: null }] }),
  ];
  for (const s of sets) for (const b of banned) assert.ok(!(s as ReadonlySet<string>).has(b), b);
});

// ── 4. Akce ──────────────────────────────────────────────────
const actions = read("actions/members.ts");
const actionBody = bodyOf(actions, "export async function updateMemberCompanyAction(");

t("4. akce: první await je guard members.company, bez members.manage, limit a hlášky před zápisem, adminTargetError za guardem", () => {
  const code = strip(actionBody);
  const firstAwait = code.indexOf("await ");
  assert.ok(code.slice(firstAwait).startsWith('await requirePermission("members.company")'));
  assert.ok(!code.includes('requirePermission("members.manage")'));
  assert.ok(actions.includes("const MEMBER_COMPANY_MAX = 200;"));
  const limit = code.indexOf("MEMBER_COMPANY_MAX");
  const write = code.indexOf("dbUpdateMemberCompany(");
  assert.ok(limit > 0 && limit < write, "limit před zápisem");
  assert.ok(code.includes("Firma smí mít nejvýš ${MEMBER_COMPANY_MAX} znaků."));
  assert.ok(code.includes("Obor smí mít nejvýš ${MEMBER_COMPANY_MAX} znaků."));
  assert.ok(code.indexOf("adminTargetError(") > code.indexOf("requirePermission("));
  assert.ok(code.indexOf("adminTargetError(") < write, "adminTargetError před zápisem");
  assert.ok(code.indexOf("getMemberById(") < code.indexOf("adminTargetError("));
  assert.ok(/dbUpdateMemberCompany\([\s\S]*?auth\.session\.memberId\s*\)/.test(code));
});

t("5. members.company je v actions/ jen v updateMemberCompanyAction, v app/api/ nikde, ostatní akce dál members.manage", () => {
  const code = strip(actions);
  const rest = code.replace(strip(actionBody), "");
  assert.ok(!rest.includes("members.company"), "mimo updateMemberCompanyAction");
  for (const f of walk(join(ROOT, "actions"))) {
    if (f.endsWith("actions/members.ts")) continue;
    assert.ok(!strip(readFileSync(f, "utf8")).includes("members.company"), f);
  }
  for (const f of walk(join(ROOT, "app/api"))) {
    assert.ok(!readFileSync(f, "utf8").includes("members.company"), f);
  }
  for (const fn of ["createMemberAction", "updateMemberEmailAction", "updateMemberJoinedAtAction"]) {
    const b = strip(bodyOf(actions, `export async function ${fn}(`));
    assert.ok(b.includes('await requirePermission("members.manage")'), fn);
  }
});

// ── 6. SQL stavebnice ────────────────────────────────────────
t("6. updateMemberCompanySql má obě pojistky, updateMemberCompany ji jen provede", () => {
  const q = strip(read("lib/db/queries/members.ts"));
  const sqlFn = bodyOf(q, "export function updateMemberCompanySql(");
  assert.ok(sqlFn.includes('actorMayChangeSql("member", actorId)'));
  assert.ok(sqlFn.includes('actorHasPermissionSql(actorId, "members.company")'));
  const wrap = bodyOf(q, "export async function updateMemberCompany(");
  assert.ok(wrap.includes("updateMemberCompanySql("));
  assert.ok(!wrap.includes(".where("), "obal nemá vlastní where");
});

t("6b. Provoz: kind access.company-changed v unionu i TERMINAL_KINDS, štítek, log jen při změně a bez hodnot", () => {
  const types = read("lib/ops/types.ts");
  assert.equal(types.split('"access.company-changed"').length - 1, 2);
  assert.ok(read("app/(app)/status/EventTable.tsx").includes('"access.company-changed": "Změna firmy a oboru"'));
  const code = strip(actionBody);
  assert.ok(code.includes('kind: "access.company-changed"'));
  const logAt = code.indexOf("logOpsEvent(");
  assert.ok(logAt > code.indexOf("dbUpdateMemberCompany("), "log až po zápisu");
  const tryAt = code.lastIndexOf("try {", logAt);
  assert.ok(tryAt > code.indexOf("dbUpdateMemberCompany("), "log ve vlastním try");
  assert.ok(code.indexOf("catch", logAt) < code.indexOf("revalidatePath("), "vlastní catch před revalidate");
  const call = code.slice(logAt, code.indexOf("});", logAt));
  assert.ok(!/\b(company|obor|newCompany|newObor)\b/.test(call.replace(/(message|kind): "[^"]*"/g, "")), "bez hodnot");
  const cond = code.slice(code.indexOf("newCompany !== ("), logAt);
  assert.ok(cond.includes("memberData.company") && cond.includes("memberData.obor"), "podmíněno změnou");
});

// ── 7. Detail, seznam ────────────────────────────────────────
t("7. detail člena dál members.manage, formulář pod !locked a members.company", () => {
  const d = read("app/(app)/admin/members/[id]/page.tsx");
  assert.ok(d.includes('requirePageSession({ permission: "members.manage" })'));
  const f = d.indexOf("<EditMemberCompanyForm");
  assert.ok(f > 0);
  const before = d.slice(Math.max(0, f - 400), f);
  assert.ok(before.includes("!locked") && before.includes('can(session, "members.company")'));
});

const page = read("app/(app)/admin/members/page.tsx");
const list = read("app/(app)/admin/members/MemberCompanyList.tsx");
const form = read("app/(app)/admin/members/EditMemberCompanyForm.tsx");

t("8. zúžená větev: MemberCompanyList jen s právem, mapování bez e-mailu, data vstupu a medical", () => {
  assert.ok(page.includes("<MemberCompanyList"));
  assert.ok(/showCompany\s*&&\s*<MemberCompanyList/.test(page));
  assert.ok(page.includes('const showCompany = can(session, "members.company")'));
  const i = page.indexOf("const companyRows");
  const block = page.slice(i, page.indexOf(": [];", i));
  assert.ok(block.includes("id: m.id") && block.includes("company: m.company") && block.includes("obor: m.obor"));
  for (const bad of ["m.email", "hasEmail", "joinedAt", "medical", "passwordHash"]) {
    assert.ok(!block.includes(bad), bad);
  }
  assert.ok(i < page.indexOf("<LeadershipPasswordList"), "mapování před LeadershipPasswordList");
});

t("9. MemberCompanyList: bez odkazu na detail a citlivých údajů, admin řádek bez formuláře, formulář s unikátními id", () => {
  for (const bad of ["/admin/members/", "email", "joinedAt", "medical", "interview", "passwordHash", "localeCompare"]) {
    assert.ok(!list.includes(bad), bad);
  }
  const iface = /interface MemberCompanyRow \{([\s\S]*?)\}/.exec(list);
  assert.ok(iface && !/\bemail\b/.test(iface[1]));
  assert.ok(list.includes("ADMIN_ONLY_MESSAGE"));
  const adminAt = list.indexOf("r.isAdmin ?");
  const adminBranch = list.slice(adminAt, list.indexOf(") : (", adminAt));
  assert.ok(adminBranch.includes("ADMIN_ONLY_MESSAGE") && !adminBranch.includes("<EditMemberCompanyForm"));
  assert.ok(list.includes('id="firma-obor"') && list.includes("scroll-mt-4"));
  assert.ok(list.includes("Firma a obor se hned ukážou v Burze, v Klientských situacích a v exportu seznamu u schůzky."));
  assert.ok(list.includes('<EmptyState title="Zatím tu nikdo není" />'));
  assert.ok(form.includes("id={`company-${memberId}`}") && form.includes("id={`obor-${memberId}`}"));
  assert.ok(form.includes("aria-label={memberName ? `Upravit firmu a obor: ${memberName}` : undefined}"));
  assert.ok(form.includes("setCompany(company.trim())") && form.includes("setObor(obor.trim())"));
});

t("10. menu a anyOf obsahují members.company, MobileNav práva nečte", () => {
  const layout = read("app/(app)/layout.tsx");
  assert.ok(layout.includes('can(session, "members.company")'));
  assert.ok(page.includes('anyOf: ["members.manage", "access.password_reset", "members.medical", "members.company", "members.reorder"]'));
  assert.ok(!read("components/layout/MobileNav.tsx").includes("members.company"));
});

t("11. nápověda: sekce jen s company, věta před „Z hesel mohou jen“, AdminHelp věta, bez em dash a iter-0", () => {
  const mod = read("components/help/sections/ModeratorHelp.tsx");
  assert.ok(/\{company && \(\s*<HelpSection\s+title="Firma a obor člena"/.test(mod));
  assert.ok(mod.includes("Změna se hned ukáže v Burze, v Klientských situacích a v exportu seznamu u schůzky."));
  const a = mod.indexOf("Z údajů členů mohou upravit jen firmu a obor a měnit pořadí členů."); // iter-053
  assert.ok(a > 0 && a < mod.indexOf("Z hesel mohou jen"));
  assert.ok(mod.includes("Ostatní správu členů a hesel dělá admin, Prezident a Viceprezident."));
  assert.ok(!mod.includes("To dělá admin, Prezident a Viceprezident."));
  assert.ok(mod.includes("seznam Hesla členů, blok Firma a obor a blok Pořadí členů.")); // iter-053
  assert.ok(read("components/help/sections/AdminHelp.tsx").includes("Firmu a obor mohou upravit i moderátor a Člen výboru, v menu Členové v bloku Firma a obor."));
  assert.ok(read("app/(app)/help/page.tsx").includes('showCompanyHelp={can(session, "members.company") && !can(session, "members.manage")}'));
  assert.ok(read("components/help/HelpPage.tsx").includes("company={showCompanyHelp}"));
  const intro = /title="Firma a obor člena"[\s\S]*?\/>/.exec(mod)![0];
  assert.ok(!intro.includes(DASH) && !/iter-0/.test(intro));
});

t("12. zúžená větev: H1 Členové jen bez Hesel členů, skokový odkaz jen s oběma bloky", () => {
  assert.ok(page.includes('{!showPasswords && <h1 className="text-2xl font-bold text-text-main">Členové</h1>}'));
  // iter-053: řádek kotev i pro blok Pořadí členů
  assert.ok(/\{showPasswords && \(showCompany \|\| showOrder\) && \(\s*<p className="[^"]*text-sm">\s*\{showCompany && \(\s*<a href="#firma-obor"/.test(page));
  assert.ok(page.includes("{showPasswords && <LeadershipPasswordList"));
});

t("14. MIN-1: nápověda Firma a obor jen bez members.manage, kdo blok vidí, ji má (plná stránka ji popisuje v AdminHelp)", () => {
  const helpPage = read("app/(app)/help/page.tsx");
  assert.ok(helpPage.includes('showCompanyHelp={can(session, "members.company") && !can(session, "members.manage")}'));
  // držitel members.manage vidí plnou stránku a AdminHelp větu o bloku
  assert.ok(read("components/help/sections/AdminHelp.tsx").includes("v menu Členové v bloku Firma a obor"));
  // zúžený pohled (blok jen bez members.manage) má sekci: moderátor i Člen výboru nemají members.manage
  assert.ok(!perms({ managementRole: "moderator" }).has("members.manage"));
  assert.ok(!perms({ functions: [{ name: "Člen výboru", permissions: null }] }).has("members.manage"));
});

t("15. LOW-1a: normalizeCompanyText nahradí řídicí znaky mezerou, oříznutí, prázdný text je null", () => {
  assert.equal(normalizeCompanyText("Firma\tA"), "Firma A");
  assert.equal(normalizeCompanyText("\u0000Firma\u007F\n"), "Firma");
  assert.equal(normalizeCompanyText("  \t \n "), null);
  assert.equal(normalizeCompanyText("  Obor  "), "Obor");
  assert.equal(normalizeCompanyText("Žluťoučký kůň"), "Žluťoučký kůň");
  const code = strip(actionBody);
  assert.ok(code.includes("normalizeCompanyText(company)") && code.includes("normalizeCompanyText(obor)"));
  assert.ok(code.indexOf("normalizeCompanyText(company)") < code.indexOf("MEMBER_COMPANY_MAX"), "normalizace před limitem");
});

t("16. LOW-1b: escapeXml odstraní znaky neplatné v XML 1.0, tab, LF a CR nechá", () => {
  assert.equal(escapeXml("a\u0000b\u0008c\u000Bd\u000Ce\u000Ef\u001Fg"), "abcdefg");
  assert.equal(escapeXml("a\tb\nc\rd"), "a\tb\nc\rd");
  assert.equal(escapeXml(`<&>"'`), "&lt;&amp;&gt;&quot;&apos;");
});

t("13. žádný em dash v nových souborech iterace", () => {
  for (const f of [
    "app/(app)/admin/members/MemberCompanyList.tsx",
    "scripts/test-iter-051-firma.ts",
    "scripts/test-iter-051-sql.ts",
  ]) {
    assert.ok(!read(f).includes(DASH), f);
  }
});

console.log(`\n${n} testů prošlo`);
