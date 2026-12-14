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
import { countInvalidNotifyIds, validateNotifyEnv, verifyTokenHashes } from "../lib/gifts/absence-notify";
import { giftToken, hashGiftToken } from "../lib/gifts/crypto";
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

const KEY = "ab".repeat(32);
const OTHER_KEY = "cd".repeat(32);
const GOOD_ENV = { RESEND_API_KEY: "re_x", RESEND_FROM_EMAIL: "a@b.cz", NEXT_PUBLIC_APP_URL: "https://app.example.cz" };

t("10. env pro notify: vyžaduje klíč, odesílatele a https URL mimo localhost", () => {
  assert.deepEqual(validateNotifyEnv(GOOD_ENV), []);
  assert.equal(validateNotifyEnv({ ...GOOD_ENV, RESEND_API_KEY: undefined }).length, 1);
  assert.equal(validateNotifyEnv({ ...GOOD_ENV, RESEND_FROM_EMAIL: " " }).length, 1);
  assert.equal(validateNotifyEnv({ ...GOOD_ENV, NEXT_PUBLIC_APP_URL: undefined }).length, 1);
  assert.equal(validateNotifyEnv({ ...GOOD_ENV, NEXT_PUBLIC_APP_URL: "http://app.example.cz" }).length, 1);
  assert.equal(validateNotifyEnv({ ...GOOD_ENV, NEXT_PUBLIC_APP_URL: "https://localhost:3000" }).length, 1);
  assert.equal(validateNotifyEnv({}).length, 3);
});

t("11. kontrola tokenů: shoda i neshoda (jiný klíč)", () => {
  const ids = ["p1", "p2", "p3"];
  const good = ids.map((id) => ({ id, tokenHash: hashGiftToken(giftToken(id, KEY)) }));
  assert.deepEqual(verifyTokenHashes(good, (id) => giftToken(id, KEY)), { matched: 3, mismatched: 0 });
  assert.deepEqual(verifyTokenHashes(good, (id) => giftToken(id, OTHER_KEY)), { matched: 0, mismatched: 3 });
  const mixed = [good[0], { id: "p2", tokenHash: "x" }];
  assert.deepEqual(verifyTokenHashes(mixed, (id) => giftToken(id, KEY)), { matched: 1, mismatched: 1 });
});

t("12. samostatné notify: jen ID v losování s unwrapped_at IS NULL", () => {
  const found = [{ id: "a", notUnwrapped: true }, { id: "b", notUnwrapped: false }];
  assert.equal(countInvalidNotifyIds(["a"], found), 0);
  assert.equal(countInvalidNotifyIds(["a", "b"], found), 1);
  assert.equal(countInvalidNotifyIds(["a", "zzz"], found), 1);
});

t("13. statické: skript čte token_hash, preflight env před zápisem, count i ve větvi „Nic k přepojení“", () => {
  const script = readFileSync(join(__dirname, "..", "scripts/gifts-remove-absent.ts"), "utf8");
  const code = script.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(code.includes("gp.token_hash"));
  assert.ok(code.indexOf("validateNotifyEnv") < code.indexOf("UPDATE gift_participant"), "env se ověřuje před zápisem");
  assert.ok(code.indexOf("checkTokens(targets)") < code.indexOf("UPDATE gift_participant"), "tokeny se ověřují před zápisem");
  const nothing = code.slice(code.indexOf('"Nic k přepojení."'), code.indexOf("Dokončení přerušeného běhu"));
  assert.ok(/UPDATE gift_draw SET participant_count = \$\{rows\.length\}/.test(nothing));
  assert.ok(!code.includes("jen těm participantům, kteří už přepojení mají"));
});

console.log(`\n${n} testů prošlo`);
