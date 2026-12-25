import createNextIntlPlugin from 'next-intl/plugin';
import { securityHeaders } from './src/config/security-headers.mjs';

const withNextIntl = createNextIntlPlugin();

/** @type {import('next').NextConfig} */
const nextConfig = {
    poweredByHeader: false,
    async headers() {
        return [{ source: '/:path*', headers: securityHeaders }];
    },
    images: {
        remotePatterns: [
            { protocol: 'https', hostname: 'utfs.io' },
            { protocol: 'https', hostname: '*.ufs.sh' },
        ]
    }
};

export default withNextIntl(nextConfig);
