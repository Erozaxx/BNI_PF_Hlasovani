/**
 * iter-054 (T-009): plán přepojení losování po absenci. Čistý modul (žádný
 * import DB ani Resendu), testuje se bez databáze.
 *
 * Pro každého nepřítomného X: kdo kupoval X (řádek, kde `receiver_id = X`)
 * nově kupuje tomu, koho si táhl X, a řádek X se smaže. Ostatní páry se nemění.
 * Řádek dárce zůstává, takže jeho osobní odkaz platí dál.
 *
 * Plán se odmítne (výjimka, nic se neudělá), když:
 * - nepřítomný není v losování jako dárce nebo ho nikdo nekupuje,
 * - nepřítomní jsou v kruhu sousedé (obecný řetězec se neřeší),
 * - nový obdarovaný je taky nepřítomný,
 * - by někdo po přepojení kupoval sám sobě.
 * Chybové hlášky neobsahují žádné jméno ani pár (tajnost losování).
 */

export interface AbsenceRow {
  /** `gift_participant.id` */
  id: string;
  /** `member.id` dárce */
  giverId: string;
  /** `member.id` obdarovaného, NULL = obdarovaný byl smazán */
  receiverId: string | null;
}

export interface AbsenceRewire {
  /** `member.id` nepřítomného. */
  absentMemberId: string;
  /** Řádek dárce, který kupoval nepřítomnému. */
  participantToUpdate: string;
  /** Koho si táhl nepřítomný (`member.id`). */
  newReceiverId: string;
  /** Řádek nepřítomného. */
  deleteParticipantId: string;
}

export class AbsencePlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AbsencePlanError";
  }
}

export function planAbsenceRewire(rows: readonly AbsenceRow[], absentMemberIds: readonly string[]): AbsenceRewire[] {
  const absent = new Set(absentMemberIds);
  if (absent.size !== absentMemberIds.length) throw new AbsencePlanError("Nepřítomní se opakují.");

  const byGiver = new Map<string, AbsenceRow>();
  for (const r of rows) byGiver.set(r.giverId, r);

  const plan: AbsenceRewire[] = [];
  for (const x of absentMemberIds) {
    const own = byGiver.get(x);
    if (!own) throw new AbsencePlanError("Nepřítomný člen není v losování.");
    const next = own.receiverId;
    if (!next) throw new AbsencePlanError("Nepřítomný člen nemá obdarovaného.");
    if (absent.has(next)) throw new AbsencePlanError("Nepřítomní jsou v kruhu sousedé.");
    const buyers = rows.filter((r) => r.receiverId === x);
    if (buyers.length !== 1) throw new AbsencePlanError("Nepřítomného člena nekupuje právě jeden dárce.");
    const buyer = buyers[0];
    if (absent.has(buyer.giverId)) throw new AbsencePlanError("Nepřítomní jsou v kruhu sousedé.");
    if (buyer.giverId === next) throw new AbsencePlanError("Po přepojení by někdo kupoval sám sobě.");
    plan.push({ absentMemberId: x, participantToUpdate: buyer.id, newReceiverId: next, deleteParticipantId: own.id });
  }

  // Závěrečná kontrola výsledného stavu: nikdo sám sobě, nikdo se vyřazeným.
  const updates = new Map(plan.map((p) => [p.participantToUpdate, p.newReceiverId]));
  const deleted = new Set(plan.map((p) => p.deleteParticipantId));
  for (const r of rows) {
    if (deleted.has(r.id)) continue;
    const receiver = updates.get(r.id) ?? r.receiverId;
    if (receiver === r.giverId) throw new AbsencePlanError("Po přepojení by někdo kupoval sám sobě.");
    if (receiver && absent.has(receiver)) throw new AbsencePlanError("Po přepojení by někdo kupoval nepřítomnému.");
  }
  return plan;
}
