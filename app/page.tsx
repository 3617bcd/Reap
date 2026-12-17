'use client';
import dynamic from 'next/dynamic';

const Editor = dynamic(() => import('@/ui/Editor'), { ssr: false, loading: () => <div className="loading">불러오는 중…</div> });

export default function Page() {
  return <Editor />;
}
