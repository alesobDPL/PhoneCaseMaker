'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import MaxWidthWrapper from '@/components/MaxWidthWrapper'
import { Button } from '@/components/ui/button'

// Never shows error.message or error.digest: both can leak internals.
export default function LocaleError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations('common.error')
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  function retry() {
    startTransition(() => {
      router.refresh()
      reset()
    })
  }

  return (
    <MaxWidthWrapper className="flex flex-1 flex-col items-center justify-center gap-4 py-16 text-center">
      <div data-testid="page-error" className="flex flex-col items-center gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p role="alert" className="text-muted-foreground">{t('description')}</p>
        <Button
          type="button"
          onClick={retry}
          disabled={isPending}
          aria-busy={isPending}
          className="min-h-touch min-w-touch duration-150 focus-visible:ring-2"
        >
          {t('retry')}
        </Button>
      </div>
    </MaxWidthWrapper>
  )
}
