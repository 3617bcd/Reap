import type { Metadata } from 'next';
import './globals.css';
import { APP_NAME } from '@/appInfo';

export const metadata: Metadata = { title: APP_NAME, description: '웹 영상 편집기 (참고용, 로컬 실행)' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" data-theme="dark">
      <body>{children}</body>
    </html>
  );
}
