import type { Metadata } from 'next';
import './globals.css';
import { displayFont, bodyFont, monoFont, labelFont } from '@/lib/fonts';
import QueryProvider from '@/components/shared/QueryProvider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';

export const metadata: Metadata = {
  title: 'RuhunuWedagedara',
  description: 'RuhunuWedagedara - Point of Sale & Inventory Management',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${displayFont.variable} ${bodyFont.variable} ${labelFont.variable} ${monoFont.variable} antialiased`}>
      <body>
        <QueryProvider>
          <TooltipProvider>{children}</TooltipProvider>
        </QueryProvider>
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}

