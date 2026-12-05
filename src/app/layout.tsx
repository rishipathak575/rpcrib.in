import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Hyperlocal Event Vendor Marketplace',
  description: 'Verified event vendors across Noida, Greater Noida, and Noida Extension.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090B] text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
