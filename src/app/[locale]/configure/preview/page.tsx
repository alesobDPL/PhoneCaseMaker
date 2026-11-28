import { db } from '@/db'
import { getConfigurationOwner, ownerWhere } from '@/lib/configurations/owner'
import { getCurrencyPreference } from '@/lib/currency-preference'
import { notFound } from 'next/navigation'
import DesignPreview from './DesignPreview'

interface PageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const Page = async ({ searchParams }: PageProps) => {
  
  const { id } = await searchParams;

  if (!id || typeof id !== 'string') {
    return notFound()
  }

  const owner = await getConfigurationOwner()
  const configuration = await db.configuration.findUnique({
    where: { id, ...ownerWhere(owner) },
  })

  if(!configuration) {
    return notFound()
  }

  const currency = await getCurrencyPreference()
  return <DesignPreview configuration={configuration} currency={currency} />
}

export default Page
