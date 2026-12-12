import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

type Line = { kind: string; status?: number; usd?: string; amount?: string; tier?: number; reason?: string };
type Toast = { id: number; text: string; tone: string };

function describe(line: Line): Omit<Toast, 'id'> | null {
  const kind = line.kind.replace(/^x402:/, '');
  if (kind === 'draw_tx') {
    const amount = line.usd ? Number(line.usd.replace(/[$,]/g, '')) : Number(line.amount ?? 0) / 1e6;
    return { text: `Drew $${amount.toFixed(2)} for an x402 call`, tone: 'blue' };
  }
  if (kind === 'response' && line.status === 200) return { text: 'Paid · 200 OK', tone: 'green' };
  if (kind === 'sweep') return { text: `Revenue repaid the line · tier ${line.tier ?? 1}`, tone: 'green' };
  if (kind === 'draw_refused') return { text: `Refused: ${String(line.reason ?? 'mandate or risk check').replace(/0x[0-9a-fA-F]{36}([0-9a-fA-F]{4})/g, '0x…$1')}`, tone: 'amber' };
  return null;
}

export function Toasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const reduced = useReducedMotion();
  const id = useRef(0);
  useEffect(() => {
    const timers = new Set<number>();
    const es = new EventSource('/api/console/stream');
    es.onmessage = (event) => {
      try {
        const next = describe(JSON.parse(event.data) as Line);
        if (!next) return;
        const key = ++id.current;
        setToasts((current) => [...current.slice(-2), { ...next, id: key }]);
        const timer = window.setTimeout(() => { setToasts((current) => current.filter((item) => item.id !== key)); timers.delete(timer); }, 5000);
        timers.add(timer);
      } catch { /* Ignore malformed stream lines. */ }
    };
    return () => { es.close(); timers.forEach(window.clearTimeout); };
  }, []);
  return (
    <div className="event-toasts" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => <motion.div key={toast.id} className="event-toast" initial={reduced ? false : { opacity: 0, x: -22, scale: 0.96 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={reduced ? { opacity: 0 } : { opacity: 0, x: -18, scale: 0.96 }} transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 28 }}><span className={`event-toast-dot ${toast.tone}`} /><span>{toast.text}</span></motion.div>)}
      </AnimatePresence>
    </div>
  );
}
