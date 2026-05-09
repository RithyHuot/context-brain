import type { Metadata } from 'next';
import { Outfit } from 'next/font/google';
import { QueryProvider } from '@/lib/query-provider';
import { AppShell } from '@/components/app-shell';
import './globals.css';

const outfit = Outfit({
  subsets: ['latin'],
  variable: '--font-outfit',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Context Brain',
  description: 'Self-hosted RAG platform for your codebase',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={outfit.variable}>
      <body>
        <QueryProvider>
          <AppShell>{children}</AppShell>
        </QueryProvider>
      </body>
    </html>
  );
}
