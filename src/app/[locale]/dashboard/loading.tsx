import { getTranslations } from 'next-intl/server'
import MaxWidthWrapper from '@/components/MaxWidthWrapper'
import { PageLoading } from '@/components/PageLoading'

export default async function DashboardLoading() {
  const t = await getTranslations('common')
  return (
    <MaxWidthWrapper>
      <PageLoading label={t('loading')} />
    </MaxWidthWrapper>
  )
}
