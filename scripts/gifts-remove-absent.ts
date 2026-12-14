/**
 * iter-054 (T-009): vyřazení nepřítomných členů z běžícího Ježíškování a
 * přepojení kruhu. Kdo kupoval nepřítomnému X, kupuje nově tomu, koho si táhl
 * X. Řádek X se smaže (`gift_mail` kaskádou), ostatní páry se nemění. Řádek
 * dárce se jen updatuje, takže jeho osobní odkaz platí dál.
 *
 * Tajnost párů: skript nikdy nevypisuje jména obdarovaných ani páry, ani v
 * dry-run, ani v chybách. Vypisuje jen jména nepřítomných (zadal je člověk),
 * UUID participantů a počty.
 *
 * Režimy:
 *   (výchozí)   dry-run: čte DB, vypíše počty a kontroly, nic nezapisuje
 *   --apply     UPDATE řádku dárce (receiver_id = nový, unwrapped_at/bought_at
 *               NULL, guard na původní receiver_id) a pak DELETE řádku X;
 *               bez transakce (LL-003), idempotentní: druhý běh = „nic k
 *               přepojení“. Přerušený běh (UPDATE prošel, DELETE ne) se při
 *               opakování dokončí smazáním řádku, který už nikdo nekupuje.
 *               Sníží `gift_draw.participant_count` na skutečný počet řádků,
 *               jinak by adminovi svítilo „Účastníků ubylo“.
 *   --apply --notify   po zápisu pošle mail „Ježíšek ti vyměnil balíček“
 *               právě přepojeným dárcům (ID se nezadávají). Před jakýmkoli
 *               zápisem se ověří env (RESEND_API_KEY, RESEND_FROM_EMAIL,
 *               NEXT_PUBLIC_APP_URL https) a shoda tokenů (hash tokenu z
 *               lokálního klíče == gift_participant.token_hash).
 *   --notify <participantId,...>   (bez --apply) opakování mailů po chybě:
 *               jen ID z aktivního losování s unwrapped_at IS NULL, a jen když
 *               je přepojení hotové (nepřítomní už v losování nejsou).
 *               Mail se nezapisuje do `gift_mail`, takže jde opakovat. Počet
 *               „dva členové“ se bere z počtu zadaných --member.
 *   Dry-run vždy ukáže počet shod tokenů přepojovaných dárců.
 *
 * DŮLEŽITÉ: coder skript NAPSAL, NESPUSTIL proti žádné DB. `.env.local` míří
 * na produkční Neon. Host z DATABASE_URL se vypíše jako první věc a
 * `EXPECT_DB_HOST` (aspoň 6 znaků) se musí shodovat i pro dry-run.
 *
 * Spuštění:
 *   EXPECT_DB_HOST=<host> npx tsx scripts/gifts-remove-absent.ts --member "Jméno Příjmení" --member "Jméno Příjmení" [--apply [--notify]]
 *   EXPECT_DB_HOST=<host> npx tsx scripts/gifts-remove-absent.ts --member "..." --member "..." --notify id1,id2   (opakování mailů)
 */
import { neon } from "@neondatabase/serverless";
import * as dotenv from "dotenv";
import { PalmsError, assertApplyAllowed, hostOfUrl } from "../lib/attendance/palms";
import { sendGiftEmail } from "../lib/email/gifts";
import { planAbsenceRewire, AbsencePlanError, type AbsenceRow } from "../lib/gifts/absence";
import { countInvalidNotifyIds, validateNotifyEnv, verifyTokenHashes } from "../lib/gifts/absence-notify";
import { buildGiftLinkUrl, giftToken } from "../lib/gifts/crypto";
import { buildGiftSwapMail } from "../lib/gifts/mail";

dotenv.config({ path: ".env.local" });

const argv = process.argv.slice(2);
const APPLY = argv.includes("--apply");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAUSE_MS = 250;

function values(flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === flag && argv[i + 1] !== undefined) out.push(argv[++i]);
  return out;
}

function fail(message: string): never {
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main() {
  const host = hostOfUrl(process.env.DATABASE_URL);
  console.log(`Target DB host: ${host ?? "(neznámý)"}`);
  const names = values("--member").map((n) => n.trim());
  const wantsNotify = argv.includes("--notify");
  const notifyArg = argv[argv.indexOf("--notify") + 1];
  const notifyIds =
    wantsNotify && notifyArg !== undefined && !notifyArg.startsWith("--")
      ? notifyArg.split(",").map((v) => v.trim()).filter(Boolean)
      : [];
  const notifyOnly = wantsNotify && !APPLY;
  if (names.length === 0 || names.some((n) => !n)) fail("Zadej aspoň jedno --member \"Jméno Příjmení\".");
  if (new Set(names).size !== names.length) fail("Jména se opakují.");
  if (notifyOnly && notifyIds.length === 0) fail("Samostatné --notify potřebuje čárkou oddělené ID participantů.");
  if (APPLY && notifyIds.length > 0) fail("--apply --notify ID nepřijímá, mail dostanou právě přepojení. ID jsou jen pro samostatné --notify.");
  if (notifyIds.some((id) => !UUID.test(id))) fail("--notify: ID participanta není UUID.");
  try {
    assertApplyAllowed(true, process.env.EXPECT_DB_HOST, host);
  } catch (err) {
    if (err instanceof PalmsError) fail(err.message);
    throw err;
  }
  console.log(`Režim: ${notifyOnly ? "jen --notify" : APPLY ? "--apply" : "dry-run"}${wantsNotify && APPLY ? " + --notify" : ""}`);
  if (wantsNotify) {
    const envErrors = validateNotifyEnv(process.env);
    if (envErrors.length > 0) fail(`--notify nejde spustit: ${envErrors.join(" ")} Nic se nezapsalo ani neodeslalo.`);
  }

  const sql = neon(process.env.DATABASE_URL!);

  // Členové: každé jméno přesně jeden řádek.
  const absentIds: string[] = [];
  for (const name of names) {
    const found = (await sql`SELECT id FROM member WHERE name = ${name}`) as { id: string }[];
    if (found.length !== 1) fail(`Jméno "${name}" sedí na ${found.length} členů, očekává se právě jeden.`);
    absentIds.push(found[0].id);
  }

  const draws = (await sql`
    SELECT id, price_text, to_char(exchange_date, 'YYYY-MM-DD') AS exchange_date, participant_count
    FROM gift_draw WHERE status = 'active'`) as { id: string; price_text: string; exchange_date: string; participant_count: number }[];
  if (draws.length !== 1) fail(`Aktivních losování je ${draws.length}, očekává se právě jedno.`);
  const draw = draws[0];

  const loadRows = async (): Promise<AbsenceRow[]> =>
    ((await sql`SELECT id, giver_id, receiver_id FROM gift_participant WHERE draw_id = ${draw.id}::uuid`) as {
      id: string;
      giver_id: string;
      receiver_id: string | null;
    }[]).map((r) => ({ id: r.id, giverId: r.giver_id, receiverId: r.receiver_id }));

  let rows = await loadRows();
  const absentSet = new Set(absentIds);
  const present = absentIds.filter((id) => rows.some((r) => r.giverId === id));
  const stillReferenced = rows.some((r) => r.receiverId !== null && absentSet.has(r.receiverId));
  console.log(`Řádků v losování: ${rows.length}, nepřítomných v losování: ${present.length} z ${absentIds.length}.`);

  type Target = { id: string; giver_id: string; token_hash: string; unwrapped_null: boolean; email: string | null };
  const loadTargets = async (ids: string[]): Promise<Target[]> => {
    const out: Target[] = [];
    for (const id of ids) {
      const t = (await sql`
        SELECT gp.id, gp.giver_id, gp.token_hash, (gp.unwrapped_at IS NULL) AS unwrapped_null, m.email
          FROM gift_participant gp JOIN member m ON m.id = gp.giver_id
         WHERE gp.id = ${id}::uuid AND gp.draw_id = ${draw.id}::uuid`) as Target[];
      if (t.length === 1) out.push(t[0]);
    }
    return out;
  };

  /** Shoda hashe tokenu z lokálního klíče s DB; neshoda nebo chybějící klíč = konec bez odeslání. */
  const checkTokens = (targets: Target[]): { matched: number; mismatched: number } => {
    try {
      return verifyTokenHashes(targets.map((t) => ({ id: t.id, tokenHash: t.token_hash })), (id) => giftToken(id));
    } catch {
      return { matched: 0, mismatched: targets.length };
    }
  };

  let updated: string[] = [];
  const stateDone = present.length === 0 && !stillReferenced;
  if (notifyOnly) {
    if (!stateDone) fail("Přepojení ještě neproběhlo (nepřítomní jsou v losování), samostatné --notify nic neposílá. Nejdřív --apply.");
    console.log("Jen --notify: přepojení je hotové, zápis se nekoná.");
  } else if (stateDone) {
    console.log("Nic k přepojení.");
    if (draw.participant_count !== rows.length) {
      console.log(`participant_count: ${draw.participant_count} -> ${rows.length}.`);
      if (APPLY) {
        await sql`UPDATE gift_draw SET participant_count = ${rows.length}::int WHERE id = ${draw.id}::uuid`;
        console.log("participant_count srovnán s počtem řádků.");
      } else {
        console.log("Dry-run: do DB se nic nezapsalo.");
      }
    }
  } else {
    // Dokončení přerušeného běhu: řádek nepřítomného, který už nikdo nekupuje, se jen smaže.
    const orphans = present.filter((id) => !rows.some((r) => r.receiverId === id));
    const orphanRowIds = orphans.map((id) => rows.find((r) => r.giverId === id)!.id);
    const toPlan = present.filter((id) => !orphans.includes(id));
    const planRows = rows.filter((r) => !orphanRowIds.includes(r.id));
    let plan;
    try {
      plan = planAbsenceRewire(planRows, toPlan);
    } catch (err) {
      if (err instanceof AbsencePlanError) fail(`Plán přepojení odmítnut: ${err.message} Nic se nezapsalo.`);
      throw err;
    }
    const removed = plan.length + orphanRowIds.length;
    console.log(`Přepojí se řádků: ${plan.length}, smaže se řádků: ${removed} (z toho dokončení přerušeného běhu: ${orphanRowIds.length}).`);
    console.log("Kontroly: každý nepřítomný v losování OK, nepřítomní nejsou sousedé OK, nikdo nekupuje sám sobě OK, nový obdarovaný není nepřítomný OK.");
    console.log(`participant_count: ${draw.participant_count} -> ${rows.length - removed}.`);

    // Preflight tokenů přepojovaných dárců (dostanou mail) PŘED jakýmkoli zápisem.
    if (wantsNotify || !APPLY) {
      const targets = await loadTargets(plan.map((p) => p.participantToUpdate));
      const tk = checkTokens(targets);
      const total = plan.length;
      console.log(`Kontrola tokenů přepojovaných dárců: shoda ${tk.matched} z ${total}.`);
      if (targets.length !== total || tk.mismatched > 0) {
        if (wantsNotify) fail("Token z lokálního EVENT_TOKEN_ENCRYPTION_KEY nesedí s DB (nebo chybí řádek), maily by měly mrtvé odkazy. Nic se nezapsalo ani neodeslalo.");
        console.log("POZOR: --notify by selhal, tokeny nesedí.");
      }
    }

    if (!APPLY) {
      console.log("Dry-run: do DB se nic nezapsalo.");
    } else {
      for (const p of plan) {
        const res = (await sql`
          UPDATE gift_participant
             SET receiver_id = ${p.newReceiverId}::uuid, unwrapped_at = NULL, bought_at = NULL
           WHERE id = ${p.participantToUpdate}::uuid AND draw_id = ${draw.id}::uuid
             AND receiver_id = ${p.absentMemberId}::uuid
           RETURNING id`) as { id: string }[];
        if (res.length !== 1) fail(`UPDATE participanta ${p.participantToUpdate} neproběhl (stav se mezitím změnil), končím. Spusť dry-run znovu.`);
        updated.push(p.participantToUpdate);
        console.log(`Přepojeno: ${p.participantToUpdate}`);
        await sql`
          DELETE FROM gift_participant
           WHERE id = ${p.deleteParticipantId}::uuid AND draw_id = ${draw.id}::uuid
             AND giver_id = ${p.absentMemberId}::uuid`;
        console.log(`Smazáno: ${p.deleteParticipantId}`);
      }
      for (const rowId of orphanRowIds) {
        const giver = rows.find((r) => r.id === rowId)!.giverId;
        await sql`DELETE FROM gift_participant WHERE id = ${rowId}::uuid AND draw_id = ${draw.id}::uuid AND giver_id = ${giver}::uuid`;
        console.log(`Smazáno: ${rowId}`);
      }
      await sql`
        UPDATE gift_draw
           SET participant_count = (SELECT count(*)::int FROM gift_participant WHERE draw_id = ${draw.id}::uuid)
         WHERE id = ${draw.id}::uuid`;

      rows = await loadRows();
      const selfBuy = rows.some((r) => r.receiverId === r.giverId);
      const leftover = rows.some((r) => absentSet.has(r.giverId) || (r.receiverId !== null && absentSet.has(r.receiverId)));
      const count = ((await sql`SELECT participant_count FROM gift_draw WHERE id = ${draw.id}::uuid`) as { participant_count: number }[])[0]
        .participant_count;
      console.log(`Kontrola po zápisu: řádků ${rows.length}, participant_count ${count}, nikdo sám sobě ${selfBuy ? "CHYBA" : "OK"}, nepřítomní v kruhu ${leftover ? "CHYBA" : "OK"}.`);
      if (selfBuy || leftover || count !== rows.length) fail("Kontrola po zápisu selhala.");
      console.log(`Participanti s novým jménem (pro opakování samostatného --notify): ${updated.join(",")}`);
    }
  }

  if (!wantsNotify) return;

  // Příjemci: --apply --notify = právě přepojení; samostatné --notify = zadaná ID po kontrole.
  const recipientIds = notifyOnly ? notifyIds : updated;
  if (recipientIds.length === 0) {
    console.log("Notify: nikdo k oslovení (nic nebylo přepojeno).");
    return;
  }
  const targets = await loadTargets(recipientIds);
  if (notifyOnly) {
    const bad = countInvalidNotifyIds(recipientIds, targets.map((t) => ({ id: t.id, notUnwrapped: t.unwrapped_null })));
    if (bad > 0) fail(`--notify: ${bad} ID není v aktivním losování nebo už balíček rozbalilo. Nic se neodeslalo.`);
  }
  const tk = checkTokens(targets);
  if (targets.length !== recipientIds.length || tk.mismatched > 0) fail("Token z lokálního klíče nesedí s DB, nic se neodeslalo.");
  console.log(`Kontrola tokenů příjemců: shoda ${tk.matched} z ${recipientIds.length}.`);

  const appUrl = process.env.NEXT_PUBLIC_APP_URL!;
  let sent = 0;
  let failed = 0;
  for (const t of targets) {
    if (!t.email || !t.email.trim()) {
      console.log(`Notify ${t.id}: přeskočeno (bez e-mailu).`);
      failed++;
      continue;
    }
    const mail = buildGiftSwapMail({
      priceText: draw.price_text,
      exchangeDate: draw.exchange_date,
      url: buildGiftLinkUrl(appUrl, giftToken(t.id)),
      removedCount: names.length,
    });
    const res = await sendGiftEmail({ memberId: t.giver_id, to: t.email, mail });
    if (res.success) sent++;
    else failed++;
    console.log(`Notify ${t.id}: ${res.success ? "odesláno" : "selhalo"}.`);
    await sleep(PAUSE_MS);
  }
  console.log(`Notify hotovo: odesláno ${sent}, selhalo ${failed}.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.name : err);
  process.exit(1);
});
