import React from 'react'
import MaxWidthWrapper from './MaxWidthWrapper'
import { Link } from '@/i18n/navigation'
import { useTranslations } from 'next-intl'

const Footer = () => {
  const t = useTranslations('common.footer')

  return (
    <footer className='bg-white relative'>
        <MaxWidthWrapper>
            <div className='border-t border-gray-200'/>

            <div className='flex flex-col items-center justify-center gap-2 py-4
            md:flex-row md:justify-between'>
                <p className='text-center text-sm text-muted-foreground md:text-left'>
                    {t('copyright', { year: new Date().getFullYear() })}
                </p>

                <Link
                href='/privacy'
                className='text-sm text-muted-foreground hover:text-gray-600'>
                {t('privacy')}
                </Link>
            </div>
        </MaxWidthWrapper>
    </footer>
  )
}

export default Footer
