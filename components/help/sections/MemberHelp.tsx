import Link from "next/link";
import { HelpSection } from "@/components/help/HelpParts";
import { DEFAULT_CHAPTER_SETTINGS, type ChapterSettings } from "@/lib/chapter/settings";
import { bonusSources } from "@/lib/semafor/bonus";
import {
  HELP_BURZA_USED_BONUS,
  HELP_SEMAFOR_ABBREVIATIONS,
  helpAttendanceMemberUnexcused,
} from "@/lib/semafor/texts";
import {
  HELP_ATTENDANCE_MEMBERS,
  HELP_ATTENDANCE_PLAN,
  HELP_ATTENDANCE_TERMS,
  HELP_BUTTON_GO_VOTE,
  HELP_PASSWORD_LOGIN,
  HELP_CALENDAR_LEGEND,
  HELP_NEUTRAL_VOTE,
  memberDashboardIntro,
  HELP_SUBJECT_EVENT_INVITE,
  HELP_SUBJECT_REMINDER,
  HELP_SUBJECT_VOTING_LINK,
  HELP_VOTING_END,
  memberDeadlineHelp,
  semaforMemberFaq,
} from "@/components/help/help-texts";

interface MemberHelpProps {
  /** iter-042: nastavení chapteru (zapnuté části, začátek schůzky). Bez něj platí výchozí stav. */
  settings?: ChapterSettings;
}

export function MemberHelp({ settings = DEFAULT_CHAPTER_SETTINGS }: MemberHelpProps = {}) {
  const bonus = bonusSources(settings);
  return (
    <div className="space-y-8">
      <HelpSection
        title="Hlasování o hostech"
        intro="O hostech se hlasuje přes osobní odkaz z mailu. V aplikaci se hlasovat nedá, tam vidíte hosty a výsledky."
        steps={[
          `Ráno v den schůzky vám přijde mail „${HELP_SUBJECT_VOTING_LINK}“. Klikněte na „${HELP_BUTTON_GO_VOTE}“.`,
          "U každého hosta zvolte „Pro“, „Nevím“, nebo „Proti“. U „Proti“ napište důvod, bez něj se hlas neuloží.",
          "Hlas se uloží hned. Dokud hlasování běží, změníte ho tlačítkem „Změnit“.",
        ]}
        note={`${HELP_VOTING_END} Kdo jak hlasoval, je vidět jménem, u „Proti“ i s důvodem. ${HELP_NEUTRAL_VOTE}`}
        faq={[
          {
            q: "Mail nepřišel.",
            a: "Mrkněte do spamu. Když tam není, napište někomu z vedení, pošle vám odkaz znovu.",
          },
          {
            q: "Proč mi chodí připomínky?",
            a: `Dokud nedáte ani jeden hlas, přijde mail „${HELP_SUBJECT_REMINDER}“, nejvýš třikrát. Po prvním hlasu už další nepřijde.`,
          },
          {
            q: "Odkaz píše, že hlasování ještě nezačalo.",
            a: "Použijte ho znovu v den schůzky.",
          },
          {
            q: "Můžu k hostovi něco napsat?",
            a: "Ano, na odkazu přes „+ Přidat poznámku“. Poznámka je bez jména.",
          },
        ]}
      />

      <HelpSection
        title="Přihlášení"
        steps={[
          "Na přihlašovací stránce zadejte e-mail, který máte vedený v chapteru, a klikněte na „Pokračovat“.",
          "Přijde vám mail „BNI Plzeň: přihlášení do aplikace“. Klikněte v něm na „Přihlásit se“.",
          "Na stránce, která se otevře, klikněte ještě jednou na „Přihlásit se“.",
        ]}
        note="Odkaz platí 15 minut a jde použít jen jednou. Přihlášení vydrží 12 hodin na zařízení, kde jste odkaz otevřeli."
        faq={[
          {
            q: "Mail nepřišel.",
            a: "Mrkněte do spamu. Když tam není, máte v chapteru nejspíš jinou adresu. Zkuste ji. Když nepřijde ani druhý mail, napište vedení chapteru.",
          },
          {
            q: "Odkaz píše, že už neplatí.",
            a: "Uplynulo 15 minut, nebo jste ho už použili. Zadejte e-mail znovu a přijde nový.",
          },
          {
            q: "Přihlásím se i z jiného zařízení?",
            a: "Ano, na každém si nechte poslat vlastní odkaz.",
          },
          {
            q: "Mám osobní odkaz od admina.",
            a: "Funguje dál. Platí 7 dní, jde použít opakovaně a den před koncem vám přijde nový.",
          },
          {
            q: "Jak se odhlásím?",
            a: "V menu dole „Odhlásit se“.",
          },
        ]}
      />

      <HelpSection title="Přihlášení heslem" intro={HELP_PASSWORD_LOGIN} />

      <HelpSection
        title="Dashboard"
        intro={memberDashboardIntro(settings)}
        faq={
          settings.burzaEnabled
            ? [
                {
                  q: "Proč se mi ukazuje otázka k burze?",
                  a: "Váš řádek v Burze pomoci je starší než 3 měsíce. Klikněte na ni a potvrďte, že platí, nebo ho upravte.",
                },
              ]
            : undefined
        }
      />

      <HelpSection
        title="Hosté a poznámky"
        intro="Na stránce Hosté jsou všichni hosté chapteru. Podle oboru je vyfiltrujete přes „Filtrovat podle činnosti“. Klik na hosta otevře jeho detail: firmu, kategorii, popis a poznámky."
        steps={[
          "V detailu hosta napište text do pole u poznámek.",
          "Klikněte na „Přidat poznámku“.",
        ]}
        note="Poznámky vidí všichni přihlášení. Jméno autora se u nich neukazuje. Uloženou poznámku nejde upravit ani smazat."
        faq={[
          {
            q: "Každé uložení přidá novou poznámku.",
            a: "Opravu napište jako další poznámku.",
          },
          {
            q: "Poznámky napsané na hlasovacím odkazu najdete i v detailu hosta.",
            a: "Na odkazu jsou vidět jen poznámky k té schůzce.",
          },
        ]}
      />

      <HelpSection
        title="Schůzky a výsledky"
        intro="Na stránce Schůzky jsou všechny schůzky se stavem Návrh, Hlasování probíhá, nebo Uzavřeno. Detail schůzky ukáže, o kterých hostech se hlasuje a do kdy."
        note="Po uzavření hlasování uvidíte v detailu schůzky „Výsledky hlasování“: počty a kdo jak hlasoval, u „Proti“ s důvodem."
      />

      <HelpSection
        title="Archiv hostů"
        intro="V archivu dohledáte hosty z minulých schůzek. Zvolte období, nebo klikněte na konkrétní schůzky. Dál můžete zúžit podle kategorie, „Zrušit filtry“ vrátí vše."
        note="U každého hosta vidíte, na kterých schůzkách byl, součet hlasů (+ pro, ~ nevím, - proti) a počet poznámek. Archiv je jen pro čtení."
      />

      <HelpSection
        title="Hlasování o akci"
        intro={`Když vedení vybírá termín nebo jinou možnost pro akci chapteru, přijde vám mail „${HELP_SUBJECT_EVENT_INVITE}“.`}
        steps={[
          "V mailu klikněte na „Zobrazit akci a hlasovat“. Přihlašovat se nemusíte.",
          "Vyberte možnosti. Nahoře je napsané, jestli jednu, víc, nebo kolik nejvýš.",
          "Klikněte na „Uložit hlasy“.",
        ]}
        faq={[
          {
            q: "Chybí mi termín.",
            a: "Pokud to vedení u akce povolilo, přidáte ho přes „Přidat novou možnost“.",
          },
          {
            q: "",
            a: "Po uzavření akce uvidíte na stejném odkazu výsledek.",
          },
        ]}
      />

      <HelpSection
        title="Pravidla chapteru"
        intro={
          <>
            Jak u nás fungují pravidla BNI, najdete na{" "}
            <Link href="/pravidla" className="underline text-primary">
              /pravidla
            </Link>
            . Stránky jsou veřejné, odkaz můžete poslat i hostovi. Kdo o čem
            rozhoduje, od hosta ke členovi, jak probíhá schůzka, absence, obory,
            etický kodex, stížnosti a semafor.
          </>
        }
      />

      {settings.mastermindEnabled && (
        <section>
          <h2 className="text-lg font-semibold mb-3">Master mind</h2>
          <p className="text-sm text-text-muted mb-3">
            Na interní schůzce přinese jeden člen téma ze své praxe a probereme ho
            u kulatého stolu. Témata čekají v zásobníku a vedení z něj vybírá.
          </p>
          <ol className="list-decimal list-inside space-y-1 text-sm mb-3">
            <li>
              Otevřete v navigaci <strong>Master mind</strong> a klikněte na{" "}
              <strong>Přihlásit případ</strong>.
            </li>
            <li>
              Vyplňte téma a v poli <strong>O čem to bude</strong> napište dvě až
              tři věty, ať ostatní vědí, jestli se přidat. Klienta popište
              obecně, bez jména.
            </li>
            <li>
              Klikněte na <strong>Přihlásit případ</strong>.
            </li>
          </ol>
          <ul className="text-sm space-y-1">
            <li>
              <strong>Kolik případů můžu mít?</strong> Nejvýš 5 otevřených, tedy
              navržených a zařazených. Případ, který už proběhl, se do limitu nepočítá.
            </li>
            <li>
              <strong>Co znamená Mám zájem?</strong> Případ se v zásobníku posune
              výš, karty jsou seřazené podle počtu zájemců. Vlastnímu případu
              zájem dát nejde.
            </li>
            <li>
              <strong>Co se stane po zařazení?</strong> Váš zájem se změní na
              přihlášku účastníka. Datum interní uvidíte na kartě případu. Odhlásit se můžete
              tlačítkem <strong>Odhlásit se</strong> u případu. Přihláška není
              evidence docházky.
            </li>
            <li>
              <strong>Kdo vidí jména zájemců?</strong> Všichni přihlášení.
            </li>
            <li>
              <strong>Kdo může případ upravit?</strong> Autor navržený případ
              kdykoli a zařazený do dne před interní. Vedení kdykoli, dokud
              případ neproběhl.
            </li>
            <li>
                <strong>Jak případ smažu?</strong> Tlačítkem{" "}
              <strong>Smazat případ</strong>, dokud není zařazený. Zařazený
              případ smaže vedení.
            </li>
            <li>
              <strong>Termín mi nesedí.</strong> Dejte vědět vedení chapteru.
            </li>
            <li>
              <strong>Co je v sekci Na řadě?</strong> Případy zařazené na
              konkrétní interní. Přihlásit se na ně můžete i bez předchozího
              zájmu, tlačítkem „Přihlásit se“.
            </li>
            <li>
              <strong>Kde jsou starší případy?</strong> Rozbalte „Proběhlé“ na
              konci stránky.
            </li>
          </ul>
        </section>
      )}

      {settings.burzaEnabled && (
        <section>
          <h2 className="text-lg font-semibold mb-3">Burza pomoci</h2>
          <p className="text-sm text-text-muted mb-3">
            Burza pomoci je seznam toho, s čím kdo z chapteru pomůže ostatním.
            Pomoc z burzy je nezištná: rada nebo krátká konzultace. Když z ní
            vznikne zakázka, je to běžný obchod a patří do doporučení.
          </p>
          <ol className="list-decimal list-inside space-y-1 text-sm mb-3">
            <li>
              Otevřete v navigaci <strong>Burza pomoci</strong> a klikněte na{" "}
              <strong>Přidat svůj řádek</strong>.
            </li>
            <li>
              Napište, s čím pomůžete, případně kontakt a poznámku, třeba kdy se
              hodí volat.
            </li>
            <li>
              Klikněte na <strong>Uložit</strong>.
            </li>
          </ol>
          <ul className="text-sm space-y-1">
            <li>
              <strong>Kdo řádek vidí?</strong> Všichni přihlášení členové, včetně
              kontaktu. Do pole <strong>Jak mě kontaktovat</strong> napište
              telefon nebo e-mail, aplikace ho nijak nepředvyplňuje.
            </li>
            <li>
              <strong>Jak řádek změním nebo smažu?</strong> V rámečku{" "}
              <strong>Tvůj řádek</strong> tlačítkem <strong>Upravit</strong>{" "}
              nebo <strong>Smazat</strong>, kdykoli. Řádek může zapsat nebo upravit
              i vedení, třeba podle papíru z interní. Vy ho pak kdykoli přepíšete.
            </li>
            <li>
              <strong>Co znamená Platí dál?</strong> Po třech měsících se u vašeho
              řádku ukáže otázka, jestli ještě platí. Tlačítko{" "}
              <strong>Platí dál</strong> posune datum potvrzení, stejně ho posune
              každé uložení řádku. Nic se neposílá e-mailem a starý řádek
              nezmizí.
            </li>
            <li>
              <strong>Pomoc a Kontakty.</strong> Na záložce{" "}
              <strong>Pomoc</strong> je, s čím kdo pomůže, na záložce{" "}
              <strong>Kontakty</strong>, na koho má kdo kontakt.
            </li>
            <li>
              <strong>Jak přidám kontakt?</strong> Na záložce{" "}
              <strong>Kontakty</strong> klikněte na{" "}
              <strong>Přidat kontakt</strong> a napište, na koho kontakt máte,
              třeba ředitel logistiky ve firmě X. Jméno ani telefon toho člověka
              nepište, kdo kontakt chce, řekne si vám. Kontaktů můžete mít až 10.
              Pro úplně jiný kontakt přidejte nový, starý nepřepisujte.
            </li>
            <li>
              <strong>Kdy použít Využil(a) jsem?</strong> Když vám někdo z burzy
              pomohl nebo jste využili jeho kontakt, klikněte na jeho kartě na{" "}
              <strong>Využil(a) jsem</strong>. Dalším kliknutím zápis smažete,
              nic se nepotvrzuje. U pomoci platí zápis pro kalendářní měsíc a
              další měsíc ho můžete zapsat znovu, u kontaktu platí trvale.
              {bonus.burza && <> {HELP_BURZA_USED_BONUS}</>}
            </li>
            <li>
              <strong>Kdo záznam uvidí?</strong> Vy a vedení. Ten, kdo pomohl
              nebo kontakt nabídl, vidí jen počet za posledních 6 měsíců, ne kdo
              ho zapsal.
            </li>
          </ul>
        </section>
      )}

      <HelpSection
        title="Klientské situace"
        intro="Klientské situace jsou podklad pro mapu společných potřeb klientů v chapteru. Každý člen má tři situace."
        steps={[
          <>
            Otevřete v navigaci <strong>Klientské situace</strong> a klikněte na{" "}
            <strong>Vyplnit své situace</strong>.
          </>,
          "U každé ze tří situací napište, kdo je klient, a přidávejte kartičky: potřeby, obavy, touhy a související potřeby. Kartičku potvrdíte klávesou Enter, další se otevře hned.",
          <>
            Mezi situacemi přepínáte tlačítky <strong>Předchozí</strong> a{" "}
            <strong>Další situace</strong>, na třetí obrazovce se vrátíte tlačítkem{" "}
            <strong>Zpět na přehled</strong>.
          </>,
        ]}
        faq={[
          {
            q: "Kdy se text uloží?",
            a: "Každá kartička se uloží hned po Enteru nebo po opuštění pole, tlačítko pro uložení všeho neexistuje. Když se uložení nepovede, text v poli zůstane a objeví se Zkusit znovu.",
          },
          {
            q: "Co se stane s textem z workshopu?",
            a: "Zůstává v rámečku nad formulářem a aplikace ho nepřepíše. Převzatou kartičku můžete upravit, u upravené je vidět původní znění.",
          },
          {
            q: "Kdo situace vidí a upravuje?",
            a: "Situace všech vidí každý přihlášený člen. Upravujete jen své, za vás je může doplnit vedení.",
          },
          {
            q: "Kde najdu mapu situací?",
            a: "Na přehledu Klientské situace pod úvodem klikněte na Mapa situací. Mapu vidí každý přihlášený člen.",
          },
          {
            q: "Co znamená vazba, předávka a shluk?",
            a: "Vazba spojuje dvě situace, které spolu souvisejí, a má typ, sílu a doložení. Předávka říká, kdo z chapteru by mohl klientovi s danou potřebou pomoct. Shluk je skupina situací se stejným tématem.",
          },
          {
            q: "Co znamená „změněno od analýzy“ a „zatím bez analýzy“?",
            a: "U situace, kterou člen po vzniku analýzy upravil, vazby zůstanou, ale citace z ní mapa skryje. Situaci, kterou analýza ještě neviděla, označí jako zatím bez analýzy. Vazby pro ni přibudou, až vedení nahraje novou analýzu.",
          },
          {
            q: "Jak dostanu všechny situace do Excelu?",
            a: "Na přehledu Klientské situace pod seznamem členů klikněte na Stáhnout tabulku (CSV). Soubor otevřete v Excelu, každá kartička je jeden řádek.",
          },
          {
            q: "Co když mi vyprší přihlášení?",
            a: "Text v poli zůstane. Zkopírujte si ho, přihlaste se znovu a vložte ho.",
          },
        ]}
      />

      {settings.giftsEnabled && (
        <HelpSection
          title="Ježíškování"
          intro="Ježíškování je tajné losování, kdo komu koupí vánoční dárek. Každý účastník dostane mail s osobním odkazem na balíček."
          steps={[
            "Klikněte v mailu na Rozbalit balíček a rozbalte ho. Uvidíte, komu dárek kupujete.",
            "Až budete mít nakoupeno, přepněte na stránce šoupátko. Každé ráno do dne předání vám chodí připomínka, dokud ho nepřepnete.",
          ]}
          faq={[
            {
              q: "Je odkaz jen můj?",
              a: "Ano, nikomu ho nepřeposílejte. Kdo ho má, vidí váš balíček. Balíček se rozbalí až kliknutím, samotné otevření odkazu nic nerozbalí.",
            },
            {
              q: "Kdo ví, komu kupuju?",
              a: "Obdarovaného vidíte vy a nikdo jiný se v aplikaci k párům nedostane, ani vedení. Páry jsou v databázi uložené čitelně, jejich tajnost drží aplikace.",
            },
            {
              q: "Mail nepřišel.",
              a: "Mrkněte do spamu. Balíček najdete i po přihlášení na kartě Ježíšek ti nechal balíček na dashboardu.",
            },
            {
              q: "Kdo spouští a ruší losování?",
              a: "Správa losování je jen po přihlášení heslem. Z přihlášení odkazem z mailu se nezobrazí.",
            },
          ]}
        />
      )}

      <HelpSection
        title="Docházka"
        steps={[
          "V menu Docházka klepněte na den.",
          "Zvolte „Nepřijdu, bez náhradníka“, nebo „Nepřijdu, pošlu náhradníka“ a napište jméno. Uloží se hned.",
          memberDeadlineHelp(settings),
          `${HELP_CALENDAR_LEGEND} Interní schůzka se počítá do docházky jako běžná a omlouváte se stejně.`,
        ]}
        note="Bez záznamu počítáme, že přijdete. Náhradník se jako absence nepočítá. Na dashboardu vidíte své absence za posledních 6 měsíců."
        faq={[
          { q: "Omluva, nebo absence?", a: HELP_ATTENDANCE_TERMS },
          {
            q: "Proč nemám záložky Zápis a Přehled?",
            a: "Záložky vidí jen správci docházky a vedení. Vy máte Moje, Členové a Omluvy.",
          },
          { q: "Co je záložka Členové?", a: HELP_ATTENDANCE_MEMBERS },
          { q: "Co je záložka Omluvy?", a: HELP_ATTENDANCE_PLAN },
          {
            q: "Kdo vidí, že chybím?",
            a: "Zápis a přehled vidí správci docházky, Prezident, Viceprezident a admin. Ostatní členové vidí u každé schůzky, jestli jste omluvený(á) a koho posíláte jako náhradníka, po schůzce i chybění bez omluvy. Vidí taky počet vašich absencí. Medical nevidí, ukáže se jim jako omluva.",
          },
          {
            q: "Proč mám absenci, i když jsem se omluvil(a)?",
            a: "Omluva bez náhradníka se podle pravidel počítá jako absence. Když pošlete náhradníka, absence to není.",
          },
          {
            q: "Co se stane s mou omluvou, když se interní schůzka zruší?",
            a: "Omluva na ten den se smaže a den se do docházky nepočítá. Když na ten den později vznikne běžná schůzka, omluvte se znovu.",
          },
          {
            q: "Jak smažu jméno náhradníka?",
            a: "Dole na stránce Docházka v části Uložená jména náhradníků.",
          },
          { q: "", a: helpAttendanceMemberUnexcused(settings.meetingTime) },
        ]}
      />

      {settings.semaforEnabled && (
        <HelpSection
          title="Semafor"
          faq={[
            ...semaforMemberFaq(bonus).map((x) => ({
              q: x.q,
              a:
                x.link === "pravidla-semafor" ? (
                  <>
                    Na stránce{" "}
                    <Link href="/pravidla/semafor" className="underline text-primary">
                      Pravidla chapteru, Semafor
                    </Link>
                    .
                  </>
                ) : (
                  x.a
                ),
            })),
            { q: "Co znamenají zkratky?", a: HELP_SEMAFOR_ABBREVIATIONS },
          ]}
        />
      )}
    </div>
  );
}
