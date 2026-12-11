/**
 * iter-054 (arch 5): losování jedním náhodným cyklem. Fisher-Yates přes
 * `crypto.randomInt`, pak `giver[i] -> receiver[(i + 1) % n]`. Každý kupuje
 * právě jednomu, každý dostane právě jeden, nikdo sám sobě a od 3 účastníků
 * ani vzájemná dvojice. Čistý modul.
 *
 * Zprávy výjimek jsou pevné texty, nikdy id ani dvojice (runtime log, R16).
 */
import { randomInt as nodeRandomInt } from "node:crypto";

export interface GiftPair {
  giverId: string;
  receiverId: string;
}

export type RandomInt = (min: number, max: number) => number;

/** Zamíchá kopii pole (Fisher-Yates), `randomInt(min, max)` vrací číslo z [min, max). */
export function shuffled<T>(items: readonly T[], randomInt: RandomInt = nodeRandomInt): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function buildGiftCycle(ids: readonly string[], randomInt: RandomInt = nodeRandomInt): GiftPair[] {
  if (ids.length < 2) throw new Error("Na losování jsou potřeba aspoň dva účastníci");
  if (new Set(ids).size !== ids.length) throw new Error("Účastníci se opakují");
  const order = shuffled(ids, randomInt);
  const pairs = order.map((giverId, i) => ({ giverId, receiverId: order[(i + 1) % order.length] }));
  assertValidAssignment(ids, pairs);
  return pairs;
}

/** Permutace bez pevného bodu nad přesně danými účastníky, jinak výjimka a nic se nezapíše. */
export function assertValidAssignment(ids: readonly string[], pairs: readonly GiftPair[]): void {
  const all = new Set(ids);
  if (pairs.length !== ids.length) throw new Error("Neplatné přiřazení");
  const givers = new Set<string>();
  const receivers = new Set<string>();
  for (const p of pairs) {
    if (!all.has(p.giverId) || !all.has(p.receiverId)) throw new Error("Neplatné přiřazení");
    if (p.giverId === p.receiverId) throw new Error("Neplatné přiřazení");
    givers.add(p.giverId);
    receivers.add(p.receiverId);
  }
  if (givers.size !== ids.length || receivers.size !== ids.length) throw new Error("Neplatné přiřazení");
}
