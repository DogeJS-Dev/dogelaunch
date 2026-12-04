/** Reads window.DOGELAUNCH_CONFIG and the dev switch. Pure: everything it needs is passed in, so it can be tested. */

export interface Config {
  chainId: number;
  chainName: string;
  rpc: string;
  explorer: string;
  faucet: string;
  /** Checksummed Park address, or '' when the app is not open yet. */
  park: string;
  deployBlock: number;
  /** Most blocks per eth_getLogs call. */
  logRange: number;
  /** Rollup data-fee oracle (DogeOS charges a second fee for the bytes a transaction takes on Dogecoin), or ''. */
  l1FeeOracle: string;
  /** Coins not shown on this site (lower-case token addresses). They still exist on the network. */
  hidden: string[];
  /** Coins shown without their picture and description (lower-case token addresses). */
  noPicture: string[];
  dev: boolean;
}

export const DEFAULTS: Config = {
  chainId: 6281971,
  chainName: 'DogeOS Chikyū Testnet',
  rpc: 'https://rpc.testnet.dogeos.com/',
  explorer: 'https://dogeos-testnet.l2scan.co',
  faucet: 'https://faucet.testnet.dogeos.com',
  park: '',
  deployBlock: 0,
  logRange: 10000,
  l1FeeOracle: '0x5300000000000000000000000000000000000002',
  hidden: [],
  noPicture: [],
  dev: false,
};

export const DEV_RPC = 'http://127.0.0.1:8545';
export const DEV_CHAIN_ID = 31337;
export const DEV_PARK_KEY = 'dogelaunch.dev.park';

const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** True only for pages served from this computer. */
export function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v.trim() : fallback;
}

/** A list of token addresses from the config, lower-cased; anything that is not an address is dropped. */
function addrList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && ADDR.test(x.trim())).map((x) => x.trim().toLowerCase()).slice(0, 5000);
}

function int(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
}

function httpUrl(v: unknown, fallback: string): string {
  const s = str(v, fallback);
  if (s === '') return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Builds the config from the raw object, the page location and a storage getter.
 * `?dev` is honoured only on localhost / 127.0.0.1: it switches to the local anvil chain and takes the Park address
 * from `&park=0x…` or localStorage. On any other host the query is ignored.
 */
export function resolveConfig(raw: unknown, loc: { hostname: string; search: string }, getItem: (k: string) => string | null): Config {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const park = str(r['park'], '');
  const cfg: Config = {
    chainId: int(r['chainId'], DEFAULTS.chainId, 1, 2 ** 40),
    chainName: str(r['chainName'], DEFAULTS.chainName).slice(0, 60) || DEFAULTS.chainName,
    rpc: httpUrl(r['rpc'], DEFAULTS.rpc) || DEFAULTS.rpc,
    explorer: httpUrl(r['explorer'], DEFAULTS.explorer),
    faucet: httpUrl(r['faucet'], DEFAULTS.faucet),
    park: ADDR.test(park) ? park : '',
    deployBlock: int(r['deployBlock'], 0, 0, Number.MAX_SAFE_INTEGER),
    logRange: int(r['logRange'], DEFAULTS.logRange, 1, 1_000_000),
    l1FeeOracle: r['l1FeeOracle'] === undefined ? DEFAULTS.l1FeeOracle : ADDR.test(str(r['l1FeeOracle'], '')) ? str(r['l1FeeOracle'], '') : '',
    hidden: addrList(r['hidden']),
    noPicture: addrList(r['noPicture']),
    dev: false,
  };
  const q = new URLSearchParams(loc.search);
  if (q.has('dev') && isLocalHost(loc.hostname)) {
    const p = q.get('park') ?? getItem(DEV_PARK_KEY) ?? '';
    cfg.dev = true;
    cfg.rpc = DEV_RPC;
    cfg.chainId = DEV_CHAIN_ID;
    cfg.chainName = 'Local dev chain';
    cfg.explorer = '';
    cfg.park = ADDR.test(p) ? p : '';
    cfg.deployBlock = 0;
    cfg.l1FeeOracle = '';
    cfg.hidden = [];
    cfg.noPicture = [];
    const range = int(q.get('range') ?? '', 0, 1, 1_000_000);
    if (range) cfg.logRange = range;
  }
  return cfg;
}
