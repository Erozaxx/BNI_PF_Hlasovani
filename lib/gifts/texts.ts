/**
 * iter-054 (arch 3, 12, sekce 21 Q1 A): všechny uživatelské texty Ježíškování
 * na jednom místě, aby šla varianta názvu vyměnit jedním souborem. Čistý modul.
 *
 * Pravidla: jméno člena se nikdy neskloňuje, stojí v 1. pádu za dvojtečkou nebo
 * v závorce. Oslovení v mailech je „Ahoj,“ bez jména. Žádná dlouhá pomlčka.
 * Žádný jiný název než Ježíšek (statický test hlídá produkční soubory).
 */

export const GIFT_NAME = "Ježíškování";
export const GIFT_DEFAULT_PRICE = "100 až 300 Kč";

/** Nadpis stránky, rok z dne předání. */
export function giftPageTitle(year: number | string): string {
  return `${GIFT_NAME} ${year}`;
}

export const GIFT_TEXTS = {
  navLabel: GIFT_NAME,
  dashboardCard: "Ježíšek ti nechal balíček",
  dashboardOpen: "Otevřít",

  // Okno s balíčkem (arch 12, bod 3)
  giverLabelWrapped: "Klikni na balíček a uvidíš komu.",
  giverLabelUnwrapped: "Kupuješ dárek:",
  boxAria: "Rozbalit balíček",
  boxWorking: "Rozbaluju…",
  priceLine: (price: string, day: string) => `Cena: ${price} · Předání: ${day}`,
  sliderHint: "Až budeš mít nakoupeno, posuň doprava.",
  sliderOff: "Zatím nenakoupeno",
  sliderOn: "Mám nakoupeno. Připomínky už nechodí.",
  sliderAria: "Mám nakoupeno",
  spamNote: "Maily od aplikace občas padají do spamu, mrkni tam.",
  ideasTitle: "Nápady na dárek",
  tipLabel: (name: string, firm: string | null, obor: string | null) => {
    const inside = [firm, obor].filter((x): x is string => !!x && x.trim() !== "").join(", ");
    return inside ? `Tip na nákup: ${name} (${inside})` : `Tip na nákup: ${name}`;
  },
  receiverInactive: "Tenhle člen je teď neaktivní, ozvi se vedení.",
  receiverGone: "Člověk, kterému kupuješ, už v chapteru není. Ozvi se vedení.",
  notInDraw: "Letos v losování nejsi. Kdyby to byla chyba, ozvi se vedení.",
  linkInvalid: "Odkaz už neplatí. Přihlas se do aplikace a otevři Ježíškování.",
  ended: "Ježíškování skončilo.",
  notStarted: "Ježíškování zatím nezačalo.",
  rateLimited: "Příliš mnoho pokusů. Zkus to za chvíli znovu.",
  actionFailed: "Nepovedlo se to uložit. Zkus to znovu.",
  unwrapFailed: "Balíček se nepodařilo rozbalit. Zkus to znovu.",
  denied: "Na tohle nemáš oprávnění.",

  // Správa
  adminTitle: "Správa",
  adminPreviewCount: (n: number) => `Do losování půjde ${n} aktivních členů.`,
  adminOmitted: (names: string[]) => `Bez e-mailu, vynechaní: ${names.join(", ")}.`,
  adminNeedTwo: "Na losování jsou potřeba aspoň dva aktivní členové.",
  adminPriceLabel: "Cena",
  adminDayLabel: "Den předání",
  adminStart: "Spustit losování",
  adminStartConfirm: "Páry uvidí jen sami dárci, ani ty je neuvidíš. Spustit losování?",
  adminAlreadyRunning: "Losování už běží.",
  adminChanged: "Mezitím se změnil seznam členů, zkontroluj náhled.",
  adminPreparing: "Losování se nedokončilo.",
  adminCancel: "Zrušit losování",
  adminCancelConfirm:
    "Zrušením se smažou všechny páry i osobní odkazy. Nové losování vytvoří nové páry a pošle nové maily. Zrušit?",
  adminClose: "Ukončit",
  adminCloseConfirm: "Ukončit Ježíškování? Smažou se všechny páry a osobní odkazy přestanou fungovat. Kdo ještě nerozbalil, už neuvidí, komu kupuje. Vrátit to nejde.",
  adminResend: "Poslat znovu",
  adminResendWait: "Poslat znovu půjde za pár minut",
  adminStartUnsent: (n: number) => `Úvodní mail neodešel: ${n}`,
  adminStartSent: (sent: number, failed: number) =>
    failed > 0 ? `Úvodní mail odešel ${sent} lidem, ${failed} se nepodařilo.` : `Úvodní mail odešel ${sent} lidem.`,
  adminUnwrapped: (x: number, n: number) => `Rozbaleno ${x} z ${n}`,
  adminBought: (y: number, n: number) => `Nakoupeno ${y} z ${n}`,
  adminInactive: (n: number, names: string[]) =>
    `Neaktivní účastníci: ${n} (${names.join(", ")}). Každý z nich měl jednomu člověku koupit dárek a jeden člověk kupuje jemu.`,
  adminRemoved: (n: number) => `Účastníků ubylo: ${n}`,
  adminInactiveBadge: "Neaktivní",
  adminTableGiver: "Dárce",
  adminTableUnwrapped: "Rozbaleno",
  adminTableBought: "Nakoupeno",
  adminTableMail: "Dnešní mail",
  adminMailSent: "odešel",
  adminMailPending: "čeká",
  adminMailNone: "nic",
  adminYes: "ano",
  adminNo: "ne",
  adminLinkNote: "Správu losování vidíš jen po přihlášení heslem, ne odkazem z mailu.",
  adminWorking: "Pracuju…",
  adminStartFailed: "Losování se nepodařilo spustit. Zkus to znovu.",
  adminCancelFailed: "Losování se nepodařilo zrušit. Zkus to znovu.",
} as const;

/** Předměty a části mailů (arch 12, bod 0 až 2). */
export const GIFT_MAIL = {
  subjectStart: "Ježíšek ti nechal balíček",
  subjectLook: "Ježíšek ti připomíná: balíček máš pořád zabalený",
  subjectBuy: "Ježíšek ti připomíná: nezapomeň na dárek",
  greeting: "Ahoj,",
  button: "Rozbalit balíček",
  buttonIdeas: "Nápady a tip, kde nakoupit",
  buttonOpen: "Otevřít balíček",
  signature: "Ježíšek",
  subjectSwap: "Ježíšek ti vyměnil balíček",
  swapIntro: (count: number) => {
    const words: Record<number, [string, string]> = {
      2: ["dva členové", "dva balíčky"],
      3: ["tři členové", "tři balíčky"],
      4: ["čtyři členové", "čtyři balíčky"],
    };
    if (count === 1) {
      return "jeden člen ve čtvrtek na interní nebude, a tak Ježíšek přehodil jeden balíček. Ten tvůj je v něm a je tam jiné jméno. Rozbal si ho znovu:";
    }
    const [who, what] = words[count] ?? ["několik členů", "několik balíčků"];
    return `${who} ve čtvrtek na interní nebudou, a tak Ježíšek přeházel ${what}. Ten tvůj je mezi nimi a je v něm jiné jméno. Rozbal si ho znovu:`;
  },
  swapNote: "Dárek pro původní jméno z balíčku už nekupuj.",
} as const;

/** Mail „buy“ odkazuje na nápady a tip (commit 2, vlna 2, arch 12). Bez nich by odkaz říkal „Tvůj balíček“. */
export const GIFT_IDEAS_ENABLED = true;
