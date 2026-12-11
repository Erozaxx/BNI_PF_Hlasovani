import type { Metadata } from "next";

/**
 * iter-054 (arch 8): osobní odkaz Ježíškování. Bez navigace aplikace (odkaz
 * nevytváří session), bez indexace. `Cache-Control: no-store` a
 * `Referrer-Policy: no-referrer` nastavuje middleware.
 */
export const metadata: Metadata = {
  title: "BNI Plzeň · Ježíškování",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function GiftLinkLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto w-full max-w-xl px-4 py-6">{children}</main>;
}
