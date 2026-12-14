/**
 * Test iter-054 T-009: plán přepojení po absenci a mail „Ježíšek ti vyměnil
 * balíček“. Bez DB a bez sítě.
 *
 * Spuštění: npx tsx scripts/test-iter-054-absence.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AbsencePlanError, planAbsenceRewire, type AbsenceRow } from "../lib/gifts/absence";
import { buildGiftSwapMail } from "../lib/gifts/mail";

const DASH = String.fromCharCode(0x2014);
let n = 0;
function t(name: string, fn: () => void) {
  fn();
  n += 1;
  console.log(`ok ${n}. ${name}`);
}

/** Kruh m0 -> m1 -> ... -> m(size-1) -> m0; řádek pi patří dárci mi. */
function ring(size: number): AbsenceRow[] {
  return Array.from({ length: size }, (_, i) => ({ id: `p${i}`, giverId: `m${i}`, receiverId: `m${(i + 1) % size}` }));
}

t("1. přepojení dvou nesousedních: kupující X kupuje tomu, koho měl X", () => {
  const plan = planAbsenceRewire(ring(8), ["m2", "m5"]);
  assert.deepEqual(plan, [
    { absentMemberId: "m2", participantToUpdate: "p1", newReceiverId: "m3", deleteParticipantId: "p2" },
    { absentMemberId: "m5", participantToUpdate: "p4", newReceiverId: "m6", deleteParticipantId: "p5" },
  ]);
});

t("2. odmítnutí sousedů (v obou směrech)", () => {
  assert.throws(() => planAbsenceRewire(ring(8), ["m2", "m3"]), AbsencePlanError);
  assert.throws(() => planAbsenceRewire(ring(8), ["m3", "m2"]), AbsencePlanError);
});

t("3. odmítnutí „sám sobě“ (kruh o dvou: po vyřazení by kupoval sám sobě)", () => {
  assert.throws(() => planAbsenceRewire(ring(2), ["m1"]), /sám sobě/);
});

t("4. odmítnutí: X není v losování, nikdo ho nekupuje, obdarovaný smazán, duplicita", () => {
  assert.throws(() => planAbsenceRewire(ring(6), ["cizi"]), /není v losování/);
  const noBuyer = ring(6).map((r) => (r.receiverId === "m2" ? { ...r, receiverId: "m3" } : r));
  assert.throws(() => planAbsenceRewire(noBuyer, ["m2"]), AbsencePlanError);
  const nullReceiver = ring(6).map((r) => (r.giverId === "m2" ? { ...r, receiverId: null } : r));
  assert.throws(() => planAbsenceRewire(nullReceiver, ["m2"]), AbsencePlanError);
  assert.throws(() => planAbsenceRewire(ring(6), ["m2", "m2"]), AbsencePlanError);
});

t("5. chybové hlášky neobsahují žádné id členů ani participantů", () => {
  for (const [rows, abs] of [[ring(8), ["m2", "m3"]], [ring(2), ["m1"]], [ring(6), ["m77"]]] as const) {
    try {
      planAbsenceRewire(rows, abs);
      assert.fail("mělo vyhodit");
    } catch (err) {
      assert.ok(err instanceof AbsencePlanError);
      assert.ok(!/\bm\d+\b|\bp\d+\b/.test(err.message), err.message);
    }
  }
});

t("6. po aplikaci plánu: nikdo sám sobě, nikdo s vyřazeným, počet o dva menší", () => {
  const rows = ring(25);
  const plan = planAbsenceRewire(rows, ["m4", "m17"]);
  const upd = new Map(plan.map((p) => [p.participantToUpdate, p.newReceiverId]));
  const del = new Set(plan.map((p) => p.deleteParticipantId));
  const after = rows.filter((r) => !del.has(r.id)).map((r) => ({ ...r, receiverId: upd.get(r.id) ?? r.receiverId }));
  assert.equal(after.length, 23);
  assert.ok(after.every((r) => r.receiverId !== r.giverId && r.receiverId !== "m4" && r.receiverId !== "m17" && r.giverId !== "m4" && r.giverId !== "m17"));
  assert.equal(new Set(after.map((r) => r.receiverId)).size, 23, "každý je obdarován právě jednou");
});

const base = { priceText: "100 až 300 Kč", exchangeDate: "2026-12-17", url: "https://example.test/j/TOKEN", removedCount: 2 };

t("7. mail o výměně: předmět a text doslova, bez jména", () => {
  const m = buildGiftSwapMail(base);
  assert.equal(m.subject, "Ježíšek ti vyměnil balíček");
  const lines = [
    "Ahoj,",
    "dva členové ve čtvrtek na interní nebudou, a tak Ježíšek přeházel dva balíčky. Ten tvůj je mezi nimi a je v něm jiné jméno. Rozbal si ho znovu:",
    "Rozbalit balíček: https://example.test/j/TOKEN",
    "Dárek pro původní jméno z balíčku už nekupuj.",
    "Cena: 100 až 300 Kč. Předání: čtvrtek 17. 12.",
    "Ježíšek",
  ];
  assert.equal(m.text, [lines[0], lines[1], "", lines[2], "", lines[3], lines[4], lines[5]].join("\n"));
  for (const l of [lines[0], lines[1], lines[3], lines[4], lines[5]]) assert.ok(m.html.includes(l), l);
  assert.ok(m.html.includes("Rozbalit balíček") && m.html.includes("https://example.test/j/TOKEN"));
});

t("8. mail o výměně: bez em-dash, jeden člen má jiné znění, tělo nepřijímá jméno", () => {
  for (const c of [1, 2, 3, 4, 7]) {
    const m = buildGiftSwapMail({ ...base, removedCount: c });
    assert.ok(!m.text.includes(DASH) && !m.html.includes(DASH));
  }
  assert.ok(buildGiftSwapMail({ ...base, removedCount: 1 }).text.includes("jeden člen ve čtvrtek na interní nebude"));
  assert.ok(!("receiverName" in base));
});

t("9. statické: GiftMailKind a CHECK v DB beze změny, skript nepoužívá transakci ani nevypisuje páry", () => {
  const mail = readFileSync(join(__dirname, "..", "lib/gifts/mail.ts"), "utf8");
  assert.ok(mail.includes('export type GiftMailKind = "start" | "look" | "buy";'));
  const ddl = readFileSync(join(__dirname, "..", "lib/gifts/ddl.ts"), "utf8");
  assert.ok(ddl.includes("kind IN ('start', 'look', 'buy')"));
  const script = readFileSync(join(__dirname, "..", "scripts/gifts-remove-absent.ts"), "utf8");
  const code = script.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/transaction|BEGIN|COMMIT/i.test(code));
  assert.ok(!/receiver_name|receiverName|m\.name/.test(code), "skript nesmí číst jména obdarovaných");
  assert.ok(/receiver_id = \$\{p\.absentMemberId\}/.test(code), "UPDATE má WHERE guard na původní receiver_id");
});

console.log(`\n${n} testů prošlo`);
