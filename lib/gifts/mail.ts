/**
 * iter-054 (arch 12): maily Ježíškování, čisté šablony. Texty ze sekce 12
 * doslova, cena a den dosazené. Jméno obdarovaného je jen v těle mailu „buy“,
 * nikdy v předmětu. Oslovení „Ahoj,“ bez jména. Jméno i cena se escapují.
 * Čistý modul (žádný import DB ani Resendu).
 */
import { escapeHtml, mailShell, type BuiltMail } from "@/lib/attendance/report";
import { formatExchangeDay } from "@/lib/gifts/dates";
import { GIFT_IDEAS_ENABLED, GIFT_MAIL } from "@/lib/gifts/texts";

export type GiftMailKind = "start" | "look" | "buy";

export interface GiftMailInput {
  kind: GiftMailKind;
  priceText: string;
  /** „YYYY-MM-DD“. */
  exchangeDate: string;
  /** Osobní odkaz `/j/[token]`. */
  url: string;
  /** Jméno obdarovaného, jen pro `buy`. */
  receiverName?: string;
  /** Přepínač vlny 2: řádek „Nápady a tip“ místo „Tvůj balíček“. */
  withIdeas?: boolean;
}

const p = (text: string) => `<p style="margin:0 0 12px;">${escapeHtml(text)}</p>`;

export function giftSubject(kind: GiftMailKind): string {
  if (kind === "start") return GIFT_MAIL.subjectStart;
  if (kind === "look") return GIFT_MAIL.subjectLook;
  return GIFT_MAIL.subjectBuy;
}

export function buildGiftMail(input: GiftMailInput): BuiltMail {
  const day = formatExchangeDay(input.exchangeDate);
  const priceDay = `Cena: ${input.priceText}. Předání: ${day}`;
  const withIdeas = input.withIdeas ?? GIFT_IDEAS_ENABLED;

  let before: string[];
  let after: string[];
  let buttonLabel: string = GIFT_MAIL.button;
  let textLinkLabel: string = GIFT_MAIL.button;

  if (input.kind === "start") {
    before = [
      GIFT_MAIL.greeting,
      "v chapteru jsme si právě vylosovali, kdo komu koupí dárek. Komu ho kupuješ ty, uvidíš po rozbalení balíčku:",
    ];
    after = [
      `Cena dárku: ${input.priceText}. Předání: ${day} na interní.`,
      "Koho máš, si nech pro sebe. Odkaz je jen tvůj, nikomu ho nepřeposílej.",
      "Každé ráno ti pošlu krátkou připomínku, dokud na stránce nepřepneš šoupátko na Mám nakoupeno.",
      GIFT_MAIL.signature,
    ];
  } else if (input.kind === "look") {
    before = [GIFT_MAIL.greeting, "ještě nevíš, komu kupuješ dárek. Rozbal si balíček:"];
    after = [priceDay, GIFT_MAIL.signature];
  } else {
    const name = input.receiverName ?? "";
    buttonLabel = withIdeas ? GIFT_MAIL.buttonIdeas : GIFT_MAIL.buttonOpen;
    textLinkLabel = withIdeas ? GIFT_MAIL.buttonIdeas : "Tvůj balíček";
    before = [`Ahoj, kupuješ dárek: ${name}`, "Nezapomeň ho koupit.", priceDay];
    after = [
      "Až budeš mít nakoupeno, přepni na stránce šoupátko a připomínky skončí.",
      GIFT_MAIL.signature,
    ];
  }

  const text = [...before, "", `${textLinkLabel}: ${input.url}`, "", ...after].join("\n");
  const html = mailShell({
    blocks: before.map(p),
    buttonLabel,
    url: input.url,
    footer: after,
  });
  return { subject: giftSubject(input.kind), text, html };
}

export interface GiftSwapMailInput {
  priceText: string;
  /** „YYYY-MM-DD“. */
  exchangeDate: string;
  /** Osobní odkaz `/j/[token]`. */
  url: string;
  /** Kolik členů vypadlo z losování (z délky plánu přepojení). */
  removedCount: number;
}

/** Mail „Ježíšek ti vyměnil balíček“ (iter-054 T-009). Bez jména, mimo `GiftMailKind` i tabulku `gift_mail`. */
export function buildGiftSwapMail(input: GiftSwapMailInput): BuiltMail {
  const before = [GIFT_MAIL.greeting, GIFT_MAIL.swapIntro(input.removedCount)];
  const after = [
    GIFT_MAIL.swapNote,
    `Cena: ${input.priceText}. Předání: ${formatExchangeDay(input.exchangeDate)}`,
    GIFT_MAIL.signature,
  ];
  const text = [...before, "", `${GIFT_MAIL.button}: ${input.url}`, "", ...after].join("\n");
  const html = mailShell({ blocks: before.map(p), buttonLabel: GIFT_MAIL.button, url: input.url, footer: after });
  return { subject: GIFT_MAIL.subjectSwap, text, html };
}
