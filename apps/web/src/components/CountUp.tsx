import { useEffect, useRef, useState } from 'react';
import { animate, useInView, useReducedMotion } from 'motion/react';

export function CountUp({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(value);
  const played = useRef(false);

  useEffect(() => {
    if (!inView || value === '–') {
      setDisplay(value);
      return;
    }
    const match = value.match(/^(\$?)([\d,]+)(\.\d+)?(.*)$/);
    if (!match || reduced || played.current) {
      setDisplay(value);
      return;
    }
    played.current = true;
    const [, prefix, integer, fraction = '', suffix] = match;
    const target = Number(`${integer.replaceAll(',', '')}${fraction}`);
    const decimals = fraction.length ? fraction.length - 1 : 0;
    const format = (v: number) => `${prefix}${v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
    setDisplay(format(0));
    const controls = animate(0, target, { duration: 1.1, ease: 'easeOut', onUpdate: (v) => setDisplay(format(v)) });
    return () => controls.stop();
  }, [inView, reduced, value]);

  return <span ref={ref}>{display}</span>;
}
