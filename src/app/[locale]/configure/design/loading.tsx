import { getTranslations } from 'next-intl/server'
import { PageLoading } from '@/components/PageLoading'

export default async function DesignLoading() {
  const t = await getTranslations('common')
  return <PageLoading label={t('loading')} />
}
