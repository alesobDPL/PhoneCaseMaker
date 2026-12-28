'use client'

import { Recursive } from 'next/font/google'
import { usePathname } from 'next/navigation'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import enCommon from '../../messages/en/common.json'
import esCommon from '../../messages/es/common.json'
import './globals.css'

const recursive = Recursive({ subsets: ['latin'] })
const messages = { es: esCommon.error, en: enCommon.error }

// This screen replaces the root layout, so it has no provider: the language comes from the route.
function languageOf(pathname: string | null): keyof typeof messages {
  return pathname?.split('/')[1] === 'en' ? 'en' : 'es'
}

// Never shows error.message or error.digest: both can leak internals.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const lang = languageOf(usePathname())
  const t = messages[lang]

  return (
    <html lang={lang}>
      <head>
        <title>{t.title}</title>
      </head>
      <body className={recursive.className}>
        <main data-testid="global-error" className="graini-light flex min-h-screen flex-col items-center justify-center gap-4 px-4 py-16 text-center">
          <h1 className="text-2xl font-semibold">{t.title}</h1>
          <p role="alert" className="text-muted-foreground">{t.description}</p>
          <button
            type="button"
            onClick={() => reset()}
            className={cn(buttonVariants(), 'min-h-touch min-w-touch duration-150 focus-visible:ring-2')}
          >
            {t.retry}
          </button>
        </main>
      </body>
    </html>
  )
}
