import type { Metadata } from 'next';
import AlertsSignup from '@/components/AlertsSignup';

export const metadata: Metadata = {
  title: 'Threat City alerts',
  description: 'Free alerts when the Threat City desk opens a new critical or high case affecting South Africa.',
};

export default function Alerts() {
  return (
    <main className="explain">
      <header className="explain-top">
        <a className="explain-back" href="/">Back to the SOC desk</a>
        <p className="explain-kicker">Threat City alerts</p>
        <h1>Hear about serious threats to South Africa as the desk finds them</h1>
      </header>
      <AlertsSignup />
      <p>
        Not ready to sign up? The desk itself is always open, and Thandi reads every case aloud there. How your details are
        used is in the <a href="/privacy">privacy notice</a>.
      </p>
    </main>
  );
}
