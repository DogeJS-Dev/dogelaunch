/**
 * The two ways to sign: the built-in wallet (an encrypted recovery phrase in this browser, the key only in memory
 * while unlocked) and the person's own EIP-1193 wallet (EIP-6963 discovery, or window.ethereum).
 */
import { domainSeparator, getAddress, parseSignature, type Hex } from 'viem';
import { english, generateMnemonic, mnemonicToAccount, type HDAccount } from 'viem/accounts';
import type { Config } from './config';
import { hexNum, toQty, type Rpc } from './rpc';
import { estimateGas, feeData, type TxReq } from './tx';
import { checkPhrase, decryptPhrase, encryptPhrase, normalizePhrase, parseVault, pinDelay, VAULT_KEY, type Vault } from './vault';

export const MODE_KEY = 'dogelaunch.wallet.mode';
export const FAILS_KEY = 'dogelaunch.wallet.fails';
export const IDLE_MS = 15 * 60 * 1000;
export const PATH = "m/44'/60'/0'/0/0" as const;

export interface Eip1193 {
  request(a: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(ev: string, fn: (...a: unknown[]) => void): void;
  removeListener?(ev: string, fn: (...a: unknown[]) => void): void;
}

export interface FoundWallet {
  id: string; // rdns or "injected"
  name: string;
  icon: string; // data: URL from the wallet, or ''
  provider: Eip1193;
}

export interface PermitSig {
  v: number;
  r: Hex;
  s: Hex;
}

export interface PermitData {
  token: string;
  tokenName: string; // raw on-chain name: the domain must match the contract's exactly
  owner: string;
  spender: string;
  value: bigint;
  nonce: bigint;
  deadline: bigint;
  chainId: number;
}

export class TypedDataRefused extends Error {}

export function permitTypedData(p: PermitData) {
  return {
    domain: { name: p.tokenName, version: '1', chainId: p.chainId, verifyingContract: p.token as Hex },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit' as const,
    message: { owner: p.owner as Hex, spender: p.spender as Hex, value: p.value, nonce: p.nonce, deadline: p.deadline },
  };
}

function splitSig(sig: Hex): PermitSig {
  const p = parseSignature(sig);
  const v = p.v !== undefined ? Number(p.v) : 27 + (p.yParity ?? 0);
  return { v: v < 27 ? v + 27 : v, r: p.r, s: p.s };
}

type Listener = () => void;

export class Wallets {
  vault: Vault | null;
  private account: HDAccount | null = null;
  external: { wallet: FoundWallet; address: string; chainOk: boolean } | null = null;
  found: FoundWallet[] = [];
  mode: 'builtin' | 'external' | 'none';
  private listeners = new Set<Listener>();
  private idleTimer = 0;

  constructor(
    private cfg: Config,
    private rpc: Rpc,
    private store: Storage,
  ) {
    this.vault = parseVault(store.getItem(VAULT_KEY));
    const m = store.getItem(MODE_KEY) ?? '';
    this.mode = m.startsWith('external:') ? 'external' : this.vault ? 'builtin' : 'none';
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  // ---------------------------------------------------------------- state

  get address(): string | null {
    if (this.mode === 'builtin') return this.vault?.address ?? null;
    if (this.mode === 'external') return this.external?.address ?? null;
    return null;
  }

  get unlocked(): boolean {
    return this.mode === 'builtin' ? this.account !== null : this.mode === 'external' ? this.external !== null : false;
  }

  /** Who signs, in words. */
  get signerLabel(): string {
    if (this.mode === 'builtin') return 'Your built-in wallet';
    if (this.mode === 'external' && this.external) return this.external.wallet.name;
    return 'No wallet';
  }

  // ---------------------------------------------------------------- built-in wallet

  private saveVault(v: Vault): void {
    this.store.setItem(VAULT_KEY, JSON.stringify(v));
    this.vault = v;
  }

  /** Makes a new 12-word wallet, encrypts it with the PIN, and leaves it unlocked. */
  async create(pin: string): Promise<void> {
    let phrase: string | null = generateMnemonic(english);
    const acct = mnemonicToAccount(phrase, { path: PATH });
    const v = await encryptPhrase(phrase, pin, acct.address);
    phrase = null;
    this.saveVault(v);
    this.useBuiltin(acct);
  }

  async restore(phraseIn: string, pin: string): Promise<void> {
    const c = checkPhrase(phraseIn);
    if (!c.ok) throw new Error(c.reason);
    const phrase = normalizePhrase(phraseIn);
    const acct = mnemonicToAccount(phrase, { path: PATH });
    const v = await encryptPhrase(phrase, pin, acct.address);
    v.backedUp = true; // they typed it in: they have it
    this.saveVault(v);
    this.useBuiltin(acct);
  }

  private useBuiltin(acct: HDAccount): void {
    this.account = acct;
    this.mode = 'builtin';
    this.store.setItem(MODE_KEY, 'builtin');
    this.clearFails();
    this.touch();
    this.emit();
  }

  /** Seconds left before another PIN try is allowed. */
  pinWait(): number {
    try {
      const f = JSON.parse(this.store.getItem(FAILS_KEY) ?? '{}') as { until?: number };
      return Math.max(0, Math.ceil(((f.until ?? 0) - Date.now()) / 1000));
    } catch {
      return 0;
    }
  }

  private failCount(): number {
    try {
      return Number((JSON.parse(this.store.getItem(FAILS_KEY) ?? '{}') as { n?: number }).n ?? 0) || 0;
    } catch {
      return 0;
    }
  }

  private noteFail(): void {
    const n = this.failCount() + 1;
    this.store.setItem(FAILS_KEY, JSON.stringify({ n, until: Date.now() + pinDelay(n) * 1000 }));
  }

  private clearFails(): void {
    this.store.removeItem(FAILS_KEY);
  }

  /** Decrypts with the PIN (with the growing wait after wrong tries). Throws a plain message. */
  private async openVault(pin: string): Promise<string> {
    if (!this.vault) throw new Error('There is no wallet in this browser');
    const wait = this.pinWait();
    if (wait > 0) throw new Error(`Too many wrong tries. Wait ${wait} seconds`);
    try {
      const phrase = await decryptPhrase(this.vault, pin);
      this.clearFails();
      return phrase;
    } catch {
      this.noteFail();
      const w = this.pinWait();
      throw new Error(w > 0 ? `Wrong PIN. Wait ${w} seconds before the next try` : 'Wrong PIN');
    }
  }

  async unlock(pin: string): Promise<void> {
    const phrase = await this.openVault(pin);
    const acct = mnemonicToAccount(phrase, { path: PATH });
    if (acct.address.toLowerCase() !== this.vault!.address.toLowerCase()) throw new Error('This wallet does not match its address');
    this.useBuiltin(acct);
  }

  /** The recovery phrase, for the Back up screen only. */
  async revealPhrase(pin: string): Promise<string> {
    return this.openVault(pin);
  }

  markBackedUp(): void {
    if (!this.vault) return;
    this.saveVault({ ...this.vault, backedUp: true });
    this.emit();
  }

  lock(): void {
    if (!this.account) return;
    this.account = null;
    clearTimeout(this.idleTimer);
    this.emit();
  }

  /** Call on any activity: the built-in wallet locks itself after 15 minutes without any. */
  touch(): void {
    if (!this.account) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => this.lock(), IDLE_MS);
  }

  removeBuiltin(): void {
    this.lock();
    this.store.removeItem(VAULT_KEY);
    this.store.removeItem(FAILS_KEY);
    this.vault = null;
    if (this.mode === 'builtin') {
      this.mode = 'none';
      this.store.removeItem(MODE_KEY);
    }
    this.emit();
  }

  /** Switch back to the built-in wallet (when there is one). */
  useBuiltinMode(): void {
    if (!this.vault) return;
    this.mode = 'builtin';
    this.store.setItem(MODE_KEY, 'builtin');
    this.emit();
  }

  // ---------------------------------------------------------------- external wallets

  /** EIP-6963 discovery, plus window.ethereum when nothing announces itself. */
  discover(): void {
    const seen = new Map<string, FoundWallet>();
    window.addEventListener('eip6963:announceProvider', (ev: Event) => {
      const d = (ev as CustomEvent).detail as { info?: { rdns?: string; name?: string; icon?: string; uuid?: string }; provider?: Eip1193 };
      if (!d?.provider || typeof d.provider.request !== 'function') return;
      const id = String(d.info?.rdns || d.info?.uuid || 'wallet').slice(0, 100);
      const icon = String(d.info?.icon ?? '');
      seen.set(id, {
        id,
        name: String(d.info?.name ?? 'Wallet').replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, '').slice(0, 40) || 'Wallet',
        icon: /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/i.test(icon) ? icon : '',
        provider: d.provider,
      });
      this.found = [...seen.values()];
      this.emit();
    });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const inj = (window as unknown as { ethereum?: Eip1193 }).ethereum;
    setTimeout(() => {
      if (inj && typeof inj.request === 'function' && ![...seen.values()].some((w) => w.provider === inj)) {
        seen.set('injected', { id: 'injected', name: 'Browser wallet', icon: '', provider: inj });
        this.found = [...seen.values()];
        this.emit();
      }
      void this.resume();
    }, 250);
  }

  /** Reconnects quietly (eth_accounts, no prompt) to the external wallet used last time. */
  private async resume(): Promise<void> {
    const m = this.store.getItem(MODE_KEY) ?? '';
    if (!m.startsWith('external:')) return;
    const w = this.found.find((f) => f.id === m.slice(9));
    if (!w) return;
    try {
      const accts = (await w.provider.request({ method: 'eth_accounts' })) as string[];
      if (accts?.[0]) await this.attach(w, accts[0]);
    } catch {
      /* stays disconnected */
    }
  }

  private handlers: { w: FoundWallet; acc: (...a: unknown[]) => void; chain: (...a: unknown[]) => void } | null = null;

  private async attach(w: FoundWallet, account: string): Promise<void> {
    this.detach();
    const chainOk = await this.chainMatches(w.provider);
    this.external = { wallet: w, address: getAddress(account), chainOk };
    this.mode = 'external';
    this.lock();
    this.store.setItem(MODE_KEY, 'external:' + w.id);
    const acc = (...a: unknown[]) => {
      const list = a[0] as string[];
      if (!list || list.length === 0) this.disconnect();
      else if (this.external) {
        this.external.address = getAddress(list[0]!);
        this.emit();
      }
    };
    const chain = () => {
      void this.chainMatches(w.provider).then((ok) => {
        if (this.external) {
          this.external.chainOk = ok;
          this.emit();
        }
      });
    };
    w.provider.on?.('accountsChanged', acc);
    w.provider.on?.('chainChanged', chain);
    this.handlers = { w, acc, chain };
    this.emit();
  }

  private detach(): void {
    if (this.handlers) {
      this.handlers.w.provider.removeListener?.('accountsChanged', this.handlers.acc);
      this.handlers.w.provider.removeListener?.('chainChanged', this.handlers.chain);
      this.handlers = null;
    }
  }

  private async chainMatches(p: Eip1193): Promise<boolean> {
    try {
      return hexNum(await p.request({ method: 'eth_chainId' })) === this.cfg.chainId;
    } catch {
      return false;
    }
  }

  /** Asks the wallet to use the configured network: switch, or add it first. */
  async ensureChain(p: Eip1193): Promise<boolean> {
    if (await this.chainMatches(p)) return true;
    const chainId = toQty(this.cfg.chainId);
    try {
      await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    } catch (e) {
      const code = (e as { code?: number }).code;
      const inner = (e as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
      if (code === 4001) throw e;
      if (code === 4902 || inner === 4902 || code === -32603 || code === undefined || code === -32000) {
        await p.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId,
              chainName: this.cfg.chainName,
              rpcUrls: [this.cfg.rpc],
              nativeCurrency: { name: 'Dogecoin', symbol: 'DOGE', decimals: 18 },
              ...(this.cfg.explorer ? { blockExplorerUrls: [this.cfg.explorer] } : {}),
            },
          ],
        });
      } else throw e;
    }
    const ok = await this.chainMatches(p);
    if (this.external && this.external.wallet.provider === p) {
      this.external.chainOk = ok;
      this.emit();
    }
    return ok;
  }

  async connect(w: FoundWallet): Promise<void> {
    const accts = (await w.provider.request({ method: 'eth_requestAccounts' })) as string[];
    if (!accts?.[0]) throw new Error('The wallet did not share an address');
    await this.attach(w, accts[0]);
    try {
      await this.ensureChain(w.provider);
    } catch {
      /* the panel shows a "Switch network" button */
    }
  }

  disconnect(): void {
    this.detach();
    this.external = null;
    this.mode = this.vault ? 'builtin' : 'none';
    if (this.vault) this.store.setItem(MODE_KEY, 'builtin');
    else this.store.removeItem(MODE_KEY);
    this.emit();
  }

  // ---------------------------------------------------------------- signing

  private chainChecked = false;

  /** Signs and sends. Returns the transaction hash. `gas` comes from the confirm step. */
  async send(req: TxReq, gas: bigint): Promise<Hex> {
    if (this.mode === 'builtin') {
      const acct = this.account;
      if (!acct) throw new Error('Unlock your wallet first');
      this.touch();
      if (!this.chainChecked) {
        // never sign for a chain other than the one the node is on (a wrong rpc or chainId in config.js)
        const id = hexNum(await this.rpc.call('eth_chainId'));
        if (id !== this.cfg.chainId) throw new Error(`The network answers as chain ${id}, but this page is set up for chain ${this.cfg.chainId}. Nothing was sent.`);
        this.chainChecked = true;
      }
      const [nonceHex, fees] = await Promise.all([this.rpc.call<string>('eth_getTransactionCount', [acct.address, 'pending']), feeData(this.rpc)]);
      const base = { chainId: this.cfg.chainId, nonce: hexNum(nonceHex), gas, value: req.value, data: req.data, ...(req.to ? { to: req.to as Hex } : {}) };
      const raw =
        fees.type === 'eip1559'
          ? await acct.signTransaction({ ...base, type: 'eip1559', maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas })
          : await acct.signTransaction({ ...base, type: 'legacy', gasPrice: fees.gasPrice });
      return this.rpc.call<Hex>('eth_sendRawTransaction', [raw]);
    }
    if (this.mode === 'external' && this.external) {
      const p = this.external.wallet.provider;
      if (!(await this.ensureChain(p))) throw new Error(`Switch your wallet to ${this.cfg.chainName} first`);
      const tx: Record<string, string> = { from: this.external.address, data: req.data, value: toQty(req.value), gas: toQty(gas) };
      if (req.to) tx['to'] = req.to;
      return (await p.request({ method: 'eth_sendTransaction', params: [tx] })) as Hex;
    }
    throw new Error('Open your wallet first');
  }

  /** EIP-2612 permit signature. Throws TypedDataRefused when an external wallet cannot sign typed data. */
  async signPermit(p: PermitData, expectedDomainSeparator: Hex): Promise<PermitSig> {
    const typed = permitTypedData(p);
    // Our typed data must hash to what the token will check, or the permit is useless.
    if (domainSeparator({ domain: typed.domain }).toLowerCase() !== expectedDomainSeparator.toLowerCase()) throw new TypedDataRefused('domain mismatch');
    if (this.mode === 'builtin') {
      if (!this.account) throw new Error('Unlock your wallet first');
      this.touch();
      return splitSig(await this.account.signTypedData(typed));
    }
    if (this.mode === 'external' && this.external) {
      const json = JSON.stringify(
        {
          ...typed,
          types: {
            EIP712Domain: [
              { name: 'name', type: 'string' },
              { name: 'version', type: 'string' },
              { name: 'chainId', type: 'uint256' },
              { name: 'verifyingContract', type: 'address' },
            ],
            ...typed.types,
          },
          message: { ...typed.message, value: typed.message.value.toString(), nonce: typed.message.nonce.toString(), deadline: typed.message.deadline.toString() },
        },
      );
      try {
        const sig = (await this.external.wallet.provider.request({ method: 'eth_signTypedData_v4', params: [this.external.address, json] })) as Hex;
        return splitSig(sig);
      } catch (e) {
        if ((e as { code?: number }).code === 4001) throw e; // the person said no: do not fall back
        throw new TypedDataRefused(String((e as Error)?.message ?? e));
      }
    }
    throw new Error('Open your wallet first');
  }

  /** Gas for a request from the current address. */
  async estimate(req: TxReq): Promise<bigint> {
    const from = this.address;
    if (!from) throw new Error('Open your wallet first');
    return estimateGas(this.rpc, from, req);
  }
}
