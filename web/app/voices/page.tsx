import type { Metadata } from 'next';
import VoiceTest from '@/components/VoiceTest';

export const metadata: Metadata = {
  title: 'Threat City voices',
  description: 'Hear each Threat City agent in its own open source voice, reading a live case.',
};

export default function Voices() {
  return (
    <main className="explain">
      <header className="explain-top">
        <a className="explain-back" href="/">Back to the SOC desk</a>
      </header>
      <VoiceTest />
    </main>
  );
}
