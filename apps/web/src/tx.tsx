import { useState } from 'react';
import { useAccount, usePublicClient, useWriteContract } from 'wagmi';
import { erc20Abi, type Abi, type Address } from 'viem';
import { sepoliaTx } from './lib';

type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[] };

/** Run one or more writes sequentially, waiting for each receipt; exposes status for the UI. */
export function useTx() {
  const { writeContractAsync } = useWriteContract();
  const pc = usePublicClient();
  const { address } = useAccount();
  const [status, setStatus] = useState<{ busy: boolean; msg?: string; err?: string; hash?: string }>({ busy: false });

  async function run(label: string, calls: Call[]) {
    if (!address) return setStatus({ busy: false, err: 'Connect a wallet on Base Sepolia first.' });
    setStatus({ busy: true, msg: `${label}…` });
    try {
      let last = '';
      for (const c of calls) {
        const hash = await writeContractAsync(c as never);
        last = hash;
        setStatus({ busy: true, msg: `${label}: waiting for ${hash.slice(0, 10)}…`, hash });
        const r = await pc!.waitForTransactionReceipt({ hash });
        if (r.status !== 'success') throw new Error('transaction reverted');
      }
      setStatus({ busy: false, msg: `${label}: done`, hash: last });
    } catch (e) {
      const m = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message;
      setStatus({ busy: false, err: m.split('\n')[0] });
    }
  }
  return { run, status, address };
}

export function TxStatus({ s }: { s: { busy: boolean; msg?: string; err?: string; hash?: string } }) {
  if (s.err) return <div className="err">{s.err}</div>;
  if (!s.msg) return null;
  return (
    <div className={s.busy ? 'muted' : 'ok'}>
      {s.msg} {s.hash && <a href={sepoliaTx(s.hash)} target="_blank" rel="noreferrer">tx↗</a>}
    </div>
  );
}

export const approve = (token: Address, spender: Address, amount: bigint): Call => ({ address: token, abi: erc20Abi, functionName: 'approve', args: [spender, amount] });
