import { db } from '@/db'
import { getConfigurationOwner, ownerWhere } from '@/lib/configurations/owner'
import { getCurrencyPreference } from '@/lib/currency-preference'
import { notFound, redirect } from 'next/navigation'
import DesignConfigurator from './DesignConfigurator'

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const Page = async ({ params, searchParams }: PageProps) => {

  const { id } = await searchParams;

  if (!id || typeof id !== 'string') {
    return notFound();
  }

  const owner = await getConfigurationOwner()
  const configuration = await db.configuration.findUnique({
    where: { id, ...ownerWhere(owner) },
    select: {
      id: true, imageUrl: true, width: true, height: true,
      color: true, model: true, material: true, finish: true,
      Order: { where: { isPaid: true }, select: { id: true }, take: 1 },
    },
  });

  if (!configuration) {
    return notFound();
  }

  if (configuration.Order.length > 0) {
    const { locale } = await params
    redirect(`/${locale}/configure/preview?id=${encodeURIComponent(configuration.id)}`)
  }

  const { imageUrl, width, height, color, model, material, finish } = configuration;
  const currency = await getCurrencyPreference()

  return (
    <DesignConfigurator
      configId={configuration.id}
      currency={currency}
      imageDimensions={{ width, height }}
      imageUrl={imageUrl}
      savedOptions={{ color, model, material, finish }}
    />
  );
}

export default Page;
