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
        domains: ["utfs.io"]
    }
};

export default withNextIntl(nextConfig);
