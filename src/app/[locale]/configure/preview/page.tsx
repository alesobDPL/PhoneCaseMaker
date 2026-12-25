import { db } from '@/db'
import { getConfigurationOwner, ownerWhere } from '@/lib/configurations/owner'
import { getCurrencyPreference } from '@/lib/currency-preference'
import { snapshotFromConfiguration } from '@/lib/orders/order-snapshot'
import { notFound, redirect } from 'next/navigation'
import DesignPreview from './DesignPreview'

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const Page = async ({ params, searchParams }: PageProps) => {

  const { id } = await searchParams;

  if (!id || typeof id !== 'string') {
    return notFound()
  }

  const owner = await getConfigurationOwner()
  const configuration = await db.configuration.findUnique({
    where: { id, ...ownerWhere(owner) },
    select: {
      id: true, color: true, model: true, finish: true, material: true,
      imageUrl: true, croppedImageUrl: true,
      Order: { where: { isPaid: true }, select: { id: true }, take: 1 },
    },
  })

  if(!configuration) {
    return notFound()
  }

  const snapshot = snapshotFromConfiguration(configuration)
  if (!snapshot) {
    // A paid design redirects here from the design page, so sending it back would loop.
    if (configuration.Order.length > 0) return notFound()
    const { locale } = await params
    redirect(`/${locale}/configure/design?id=${encodeURIComponent(configuration.id)}`)
  }

  const { model, color, finish, material, croppedImageUrl } = snapshot
  const currency = await getCurrencyPreference()
  return (
    <DesignPreview
      configuration={{ id: configuration.id, color, model, finish, material, croppedImageUrl }}
      currency={currency}
    />
  )
}

export default Page
