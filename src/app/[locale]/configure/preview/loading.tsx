import { getTranslations } from 'next-intl/server'
import { PageLoading } from '@/components/PageLoading'

export default async function PreviewLoading() {
  const t = await getTranslations('common')
  return <PageLoading label={t('loading')} />
}
