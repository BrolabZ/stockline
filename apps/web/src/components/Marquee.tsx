import { useReducedMotion } from 'motion/react';

const items = ['Base', 'Coinbase B20 tokenized stocks', 'Chainlink NAV feeds', 'x402', 'Model Context Protocol', 'Foundry', 'ERC-4626'];

export function Marquee() {
  const reduced = useReducedMotion();
  return (
    <div className={`built-marquee ${reduced ? 'still' : ''}`} aria-label={`Built with ${items.join(', ')}`}>
      <div className="built-track">
        {[0, 1].map((copy) => (
          <div className="built-set" key={copy} aria-hidden={copy === 1}>
            {items.map((item) => <span key={item}>{item}</span>)}
          </div>
        ))}
      </div>
    </div>
  );
}
