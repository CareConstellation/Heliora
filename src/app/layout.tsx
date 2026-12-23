import './globals.css';
import type { Metadata, Viewport } from 'next';
import { Geist } from 'next/font/google';
import { headers } from 'next/headers';
import { ThemeProvider } from '@/components/ThemeProvider';
import { Providers } from '@/context/Providers';
import OfflineIndicator from '@/components/layout/OfflineIndicator';
import { FRAME_BUSTING_SCRIPT } from '@/lib/frameBusting';

const geistSans = Geist({
  subsets: ['latin'],
  variable: '--font-geist-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Heliora — Decentralized Healthcare',
  description:
    'Decentralized, privacy-preserving healthcare management and encrypted medical records on Stellar.',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Heliora',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0ea5e9',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const headerList = await headers();
  const nonce = headerList.get('x-nonce') || undefined;

  return (
    <html lang="en" className={geistSans.variable} suppressHydrationWarning>
      <head>
        {nonce && <meta name="csp-nonce" content={nonce} />}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: FRAME_BUSTING_SCRIPT }} />
      </head>
      <body>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <Providers>
            {/* App-wide connectivity + pending sync banner (#355); replaces OfflineBanner. */}
            <OfflineIndicator />
            <main id="main-content" tabIndex={-1}>
              {children}
            </main>
          </Providers>
        </ThemeProvider>
      </body>
    </html>
  );
}
