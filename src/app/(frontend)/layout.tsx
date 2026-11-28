import type { Metadata } from "next"
import { SiteDocument, siteMetadata } from "@/components/layout/site-document"
import { HeaderServer } from "@/components/layout/header-server"
import { Footer } from "@/components/layout/footer"
import { PasskeyHotkey } from "@/components/auth/PasskeyHotkey"

export const metadata: Metadata = siteMetadata

export default function FrontendLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <SiteDocument>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-cyan-400 focus:text-black focus:font-semibold focus:rounded-md"
      >
        Skip to content
      </a>
      <HeaderServer />
      <main id="main-content" className="pt-16">{children}</main>
      <Footer />
      {/* Press "K" anywhere on the marketing site to sign in with a passkey. */}
      <PasskeyHotkey />
    </SiteDocument>
  )
}