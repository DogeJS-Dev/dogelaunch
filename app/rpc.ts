/** A small JSON-RPC client: timeouts, batches (with a fallback to single calls), and an "is the network answering" signal. */

export class RpcError extends Error {
  constructor(
    message: string,
    public code?: number,
    public data?: unknown,
  ) {
    super(message);
  }
}

export interface Call {
  method: string;
  params: unknown[];
}

type Listener = (ok: boolean) => void;

const MAX_BATCH = 50;

export class Rpc {
  private id = 1;
  private batchOk = true;
  private listeners: Listener[] = [];
  ok = true;

  constructor(
    public url: string,
    private timeoutMs = 15000,
  ) {}

  onStatus(fn: Listener): void {
    this.listeners.push(fn);
  }

  private mark(ok: boolean): void {
    if (ok !== this.ok) {
      this.ok = ok;
      for (const l of this.listeners) l(ok);
    }
  }

  private async post(body: unknown): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!res.ok) throw new RpcError(`The network answered ${res.status}`, -32000 - res.status);
      const j = (await res.json()) as unknown;
      this.mark(true);
      return j;
    } catch (e) {
      if (e instanceof RpcError) {
        this.mark(false);
        throw e;
      }
      this.mark(false);
      throw new RpcError('The network is not answering', -1);
    } finally {
      clearTimeout(timer);
    }
  }

  private static unwrap(r: unknown): unknown {
    const o = r as { result?: unknown; error?: { message?: string; code?: number; data?: unknown } };
    if (o && o.error) throw new RpcError(String(o.error.message ?? 'error'), o.error.code, o.error.data);
    if (!o || !('result' in o)) throw new RpcError('Bad answer from the network');
    return o.result;
  }

  async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const j = await this.post({ jsonrpc: '2.0', id: this.id++, method, params });
    return Rpc.unwrap(j) as T;
  }

  /** Several calls; each entry is the result or an RpcError. Uses JSON-RPC batches, or single calls if refused. */
  async batch(calls: Call[]): Promise<(unknown | RpcError)[]> {
    const out: (unknown | RpcError)[] = [];
    for (let i = 0; i < calls.length; i += MAX_BATCH) {
      const part = calls.slice(i, i + MAX_BATCH);
      out.push(...(await this.batchPart(part)));
    }
    return out;
  }

  private async batchPart(calls: Call[]): Promise<(unknown | RpcError)[]> {
    if (calls.length === 1 || !this.batchOk) {
      return Promise.all(calls.map((c) => this.call(c.method, c.params).catch((e: unknown) => (e instanceof RpcError ? e : new RpcError(String(e))))));
    }
    const first = this.id;
    const body = calls.map((c, k) => ({ jsonrpc: '2.0', id: first + k, method: c.method, params: c.params }));
    this.id += calls.length;
    const j = await this.post(body);
    if (!Array.isArray(j)) {
      this.batchOk = false; // the server does not do batches: single calls from now on
      return this.batchPart(calls);
    }
    const byId = new Map<number, unknown>();
    for (const r of j) byId.set(Number((r as { id: unknown }).id), r);
    return calls.map((_, k) => {
      const r = byId.get(first + k);
      if (r === undefined) return new RpcError('Missing answer');
      try {
        return Rpc.unwrap(r);
      } catch (e) {
        return e as RpcError;
      }
    });
  }
}

/** Throws the first error in a batch result, else returns the values. */
export function all<T extends unknown[]>(rs: (unknown | RpcError)[]): T {
  for (const r of rs) if (r instanceof RpcError) throw r;
  return rs as T;
}

export const hexNum = (h: unknown): number => Number(BigInt(h as string));
export const hexBig = (h: unknown): bigint => BigInt(h as string);
export const toQty = (n: number | bigint): string => '0x' + n.toString(16);
