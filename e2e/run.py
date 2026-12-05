#!/usr/bin/env python3
"""End-to-end test of the DogeLaunch web app against the local dev chain (Python Playwright).

Run from anywhere:  python3 e2e/run.py   [--shots DIR]   (or `npm run app:e2e`)

Needs: the built app (npm run app:build), Playwright for Python with Chromium, and the
Foundry tools in ~/.cache-os (scripts/setup.sh). Starts the dev chain (npm run chain) and a
static server on 127.0.0.1:8881 when they are not already running. Re-runnable: every run makes a fresh wallet and a
coin with a new ticker. Every step is checked on chain, not only in the page.

Screenshots (desktop, launch, wallet, confirm, toast, closed, phone tabs, reduced motion) go to --shots (default
e2e/shots). The recovery phrase screen is never photographed.
"""
import json, os, random, re, struct, subprocess, sys, time, urllib.request, zlib
from decimal import Decimal
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
CODE = PKG.parent.parent
WORKSPACE = PKG.parent.name == 'packages' and (CODE / 'shared').is_dir() and (CODE.parent / 'dogejs' / 'site').is_dir()  # inside the DogeJS workspace, or this repository on its own
SITE = CODE.parent / 'dogejs' / 'site' if WORKSPACE else PKG / 'dist'
TOOLS = Path(os.environ.get('OS_TOOLS', Path.home() / '.cache-os')) / 'foundry-v1.5.1'
CAST = os.environ.get('CAST', str(TOOLS / 'cast'))
RPC = 'http://127.0.0.1:8545'
BASE = 'http://127.0.0.1:8881/os/dogelaunch/'
SHOTS = Path(sys.argv[sys.argv.index('--shots') + 1]) if '--shots' in sys.argv else PKG / 'e2e' / 'shots'
SHOTS.mkdir(parents=True, exist_ok=True)
E18 = 10 ** 18
PIN = '493817'


def type_pin(page, pid, value, other_toggle=True):
    """Types a PIN into the six boxes (or, for a passphrase, the longer field)."""
    if value.isdigit() and len(value) == 6:
        page.click(f'#{pid}-1')
        page.keyboard.type(value)
    else:
        if page.locator(f'#{pid}').is_hidden():
            field = page.locator(f'#{pid}-1').locator('xpath=ancestor::div[contains(@class,"dl-pinfield")]')
            field.locator('.dl-pinother').click()
        page.fill(f'#{pid}', value)

passed = []


def step(name):
    print(f'  ok  {name}', flush=True)
    passed.append(name)


def rpc(method, params=None):
    req = urllib.request.Request(RPC, data=json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or []}).encode(), headers={'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=10) as r:
        j = json.loads(r.read())
    if 'error' in j:
        raise RuntimeError(f"{method}: {j['error']}")
    return j['result']


def call(to, sig, *args):
    out = subprocess.run([CAST, 'call', to, sig, *map(str, args), '--rpc-url', RPC], capture_output=True, text=True, check=True).stdout.strip()
    return out.split()[0]


def bal(addr):
    return int(rpc('eth_getBalance', [addr, 'latest']), 16)


def tok(token, addr):
    return int(call(token, 'balanceOf(address)(uint256)', addr))


def allowance(token, owner, spender):
    return int(call(token, 'allowance(address,address)(uint256)', owner, spender))


def dec(wei):
    """wei -> exact decimal string"""
    s = str(Decimal(wei) / Decimal(E18))
    if 'E' in s or 'e' in s:
        s = format(Decimal(wei) / Decimal(E18), 'f')
    return s.rstrip('0').rstrip('.') if '.' in s else s


def last_tx_from(addr):
    """Input selector of the newest transaction sent by addr."""
    n = int(rpc('eth_blockNumber'), 16)
    for b in range(n, max(-1, n - 20), -1):
        blk = rpc('eth_getBlockByNumber', [hex(b), True])
        for t in reversed(blk['transactions']):
            if t['from'].lower() == addr.lower():
                return t['input'][:10], t
    return None, None


def up(url):
    try:
        urllib.request.urlopen(url, timeout=2)
        return True
    except Exception:
        return False


def ensure_chain():
    try:
        rpc('eth_chainId')
    except Exception:
        print('starting the dev chain (npm run chain)…', flush=True)
        subprocess.Popen(['npm', 'run', 'chain'], cwd=PKG, stdout=open('/tmp/dl-e2e-chain.log', 'w'), stderr=subprocess.STDOUT, start_new_session=True)
        for _ in range(240):
            time.sleep(0.5)
            if (PKG / '.dev-chain.json').exists():
                try:
                    rpc('eth_chainId')
                    d = json.loads((PKG / '.dev-chain.json').read_text())
                    if call(d['park'], 'tokenCount()(uint256)'):
                        break
                except Exception:
                    pass
        else:
            sys.exit('the dev chain did not start: see /tmp/dl-e2e-chain.log')
    return json.loads((PKG / '.dev-chain.json').read_text())


def ensure_server():
    if not up(BASE):
        cmd = ['python3', 'tools/strict_server.py', 'dogejs/site', '8881'] if WORKSPACE else ['python3', '-m', 'http.server', '8881', '--bind', '127.0.0.1', '--directory', str(SITE)]
        subprocess.Popen(cmd, cwd=CODE.parent if WORKSPACE else PKG, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        for _ in range(40):
            time.sleep(0.25)
            if up(BASE):
                break


def make_png(w=420, h=300):
    """A colourful PNG bigger than 8 KB, so the app has to shrink and re-encode it."""
    rows = []
    rnd = random.Random(7)
    for y in range(h):
        row = bytearray([0])
        for x in range(w):
            row += bytes([(x * 255 // w) ^ rnd.randrange(40), (y * 255 // h), (x * y) % 256])
        rows.append(bytes(row))
    raw = zlib.compress(b''.join(rows), 9)
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', raw) + chunk(b'IEND', b'')


FAKE_WALLET = """
(() => {
  const RPC = 'http://127.0.0.1:8545', ACCOUNT = '%ACCOUNT%', NO_TYPED = %NO_TYPED%;
  let id = 1;
  const ls = {};
  async function rpc(method, params) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }) });
    const j = await r.json();
    if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
    return j.result;
  }
  window.__fakeCalls = [];
  const provider = {
    async request({ method, params }) {
      window.__fakeCalls.push(method);
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [ACCOUNT];
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'eth_signTypedData_v4' && NO_TYPED) { const e = new Error('The method eth_signTypedData_v4 is not supported'); e.code = 4200; throw e; }
      return rpc(method, params || []);
    },
    on(ev, fn) { (ls[ev] = ls[ev] || []).push(fn); },
    removeListener(ev, fn) { ls[ev] = (ls[ev] || []).filter((f) => f !== fn); },
  };
  const detail = Object.freeze({ info: { uuid: '6d3b5a40-0000-4000-8000-000000000001', name: 'Test Wallet', rdns: 'dev.dogejs.testwallet',
    icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 8 8%22%3E%3Crect width=%228%22 height=%228%22 fill=%22%239B6BFF%22/%3E%3C/svg%3E' }, provider });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
})();
"""


PARTY_SHOT = False


def wait_ok_toast(page, contains, timeout=60000):
    loc = page.locator('.dl-toast[data-kind="ok"]', has_text=contains).first
    try:
        loc.wait_for(timeout=timeout)
    except Exception:
        fails = page.locator('.dl-toast[data-kind="fail"]').all_inner_texts()
        raise AssertionError(f'no ok toast with {contains!r}; failed toasts: {fails}')
    # a swap ends with a little party in the middle of the screen: check it, then close it
    if contains.startswith('Swap'):
        pt = page.locator('.dl-pt')
        expect(pt).to_contain_text('Swap done!', timeout=5000)
        global PARTY_SHOT
        if not PARTY_SHOT:
            page.wait_for_timeout(450)
            page.screenshot(path=str(SHOTS / 'dl-swap-party.png'))
            PARTY_SHOT = True
        pt.locator('button.dl-ls-go').click()
        expect(pt).to_have_count(0)
    return loc


def confirm(page):
    sheet = page.locator('#dl-confirm')
    expect(sheet).to_be_visible()
    go = sheet.locator('button.dl-go')
    expect(go).to_be_enabled(timeout=20000)
    expect(sheet.locator('.dl-cf')).to_contain_text('Network fee')
    expect(sheet.locator('.dl-cf')).to_contain_text('about')
    go.click()
    expect(sheet).to_be_hidden()


def swap_button(page, starts, timeout=20000):
    go = page.locator('#dl-swap-go')
    expect(go).to_have_text(re.compile('^' + re.escape(starts)), timeout=timeout)
    expect(go).to_be_enabled()
    return go


def close_sheets(page):
    for _ in range(3):
        if page.locator('dialog[open]').count() == 0:
            return
        page.keyboard.press('Escape')
        page.wait_for_timeout(150)


def main():
    dev = ensure_chain()
    ensure_server()
    park = dev['park']
    tokens = {t['symbol']: t['address'] for t in dev['tokens']}
    WOW, PARKT = tokens['WOW'], tokens['PARK']
    funder = dev['accounts'][0]
    ext_acct = dev['accounts'][6]['address']
    ext_acct2 = dev['accounts'][7]['address']
    to_acct = dev['accounts'][9]['address']
    url = f'{BASE}?dev&park={park}'
    SHOTS.mkdir(parents=True, exist_ok=True)
    print(f'DogeLaunch e2e: park {park}, {int(call(park, "tokenCount()(uint256)"))} coins', flush=True)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.goto(url)
        expect(page.locator('#dl-rows li').first).to_be_visible(timeout=20000)
        expect(page.locator('#dl-status')).to_contain_text('test coins, no value')

        # ---- coins list and chart
        n_rows = page.locator('#dl-rows li').count()
        assert n_rows >= 3, n_rows
        page.locator('#dl-rows button', has_text='Much Wow').first.click()
        expect(page).to_have_url(re.compile('#c=' + WOW))
        expect(page.locator('.dl-coinhead')).to_contain_text('Much Wow')
        expect(page.locator('.dl-trades-ul li').first).to_be_visible(timeout=20000)
        assert page.locator('.dl-trades-ul li').count() >= 3
        page.locator('.dl-tf-b', has_text='1h').click()
        page.locator('.dl-tf-b', has_text='5m').click()
        page.locator('.dl-tab', has_text='Top').click()
        page.locator('.dl-tab', has_text='Trending').click()
        page.locator('.dl-tab', has_text='New').click()
        page.fill('#dl-q', 'wow')
        expect(page.locator('#dl-rows li')).to_have_count(1)
        page.fill('#dl-q', '')
        step(f'coins list ({n_rows} coins), chart and recent trades shown')

        # ---- create a built-in wallet
        page.click('#dl-pill')
        page.get_by_role('button', name='Create a wallet here').click()
        type_pin(page, 'dl-cr-1', PIN)
        type_pin(page, 'dl-cr-2', PIN)
        page.get_by_role('button', name='Create wallet').click()
        expect(page.locator('#dl-wallet')).to_contain_text('Your coins', timeout=20000)
        vault = json.loads(page.evaluate("localStorage.getItem('dogelaunch.wallet.v1')"))
        addr = vault['address']
        assert vault['iterations'] >= 600000 and len(vault['ciphertext']) > 40
        stored = json.dumps(page.evaluate('({...localStorage})'))
        assert 'junk' not in stored and 'privateKey' not in stored
        step(f'built-in wallet created ({addr}); only ciphertext stored')

        # ---- fund it from a dev key
        subprocess.run([CAST, 'send', '--private-key', funder['privateKey'], addr, '--value', '200ether', '--rpc-url', RPC], check=True, capture_output=True)
        assert bal(addr) == 200 * E18
        expect(page.locator('#dl-wbal-doge')).to_have_text('200', timeout=20000)
        expect(page.locator('#dl-pill-t')).to_contain_text('200')
        close_sheets(page)
        step('funded with 200 DOGE from a dev key; balance shows in the panel and the pill')

        # ---- buy WOW with 10 DOGE
        page.goto(url + '#c=' + WOW)
        expect(page.locator('.dl-coinhead')).to_contain_text('Much Wow', timeout=20000)
        page.fill('#dl-pay', '10')
        go = swap_button(page, 'Swap 10 DOGE for about')
        label = go.inner_text()
        quote = int(call(park, 'quoteBuy(address,uint256)(uint256)', WOW, 10 * E18))
        page.screenshot(path=str(SHOTS / 'dl-desktop.png'))
        go.click()
        expect(page.locator('#dl-confirm')).to_contain_text('You get at least')
        expect(page.locator('#dl-confirm')).to_contain_text(WOW[-4:])
        expect(page.locator('#dl-confirm button.dl-go')).to_be_enabled(timeout=20000)
        page.screenshot(path=str(SHOTS / 'dl-confirm.png'))
        confirm(page)
        wait_ok_toast(page, 'Swap 10 DOGE')
        page.screenshot(path=str(SHOTS / 'dl-toast.png'))
        wow = tok(WOW, addr)
        sel, _ = last_tx_from(addr)
        assert sel == '0xa59ac6dd', sel  # buy
        assert wow >= quote * 98 // 100 and wow > 0, (wow, quote)
        assert 189 * E18 < bal(addr) < 190 * E18
        step(f'buy: "{label}" -> {dec(wow)} WOW on chain (buy(), >= quote - 2%)')

        # ---- sell part of it (permit path)
        page.click('.dl-flip')
        expect(page.locator('.dl-tok').first).to_contain_text('WOW')
        half = wow // 2
        before = bal(addr)
        page.fill('#dl-pay', dec(half))
        sell_quote = int(call(park, 'quoteSell(address,uint256)(uint256)', WOW, half))
        swap_button(page, 'Swap ').click()
        confirm(page)
        wait_ok_toast(page, 'for DOGE')
        sel, _ = last_tx_from(addr)
        assert sel == '0x4600ab97', sel  # sellWithPermit
        assert tok(WOW, addr) == wow - half
        assert allowance(WOW, addr, park) == 0  # the permit was for exactly tokensIn
        gained = bal(addr) - before
        assert gained > sell_quote * 97 // 100, (gained, sell_quote)
        step(f'sell with permit: {dec(half)} WOW -> +{dec(gained)} DOGE (sellWithPermit, allowance back to 0)')

        # ---- coin -> coin (WOW -> PARK)
        page.locator('.dl-tok').nth(1).click()
        page.locator('#dl-pick .dl-pick-b', has_text='Doge Park').click()
        expect(page.locator('.dl-tok').nth(1)).to_contain_text('PARK')
        rest = tok(WOW, addr)
        part = rest // 3
        park_before = tok(PARKT, addr)
        page.fill('#dl-pay', dec(part))
        swq = int(call(park, 'quoteSwap(address,uint256,address)(uint256)', WOW, part, PARKT))
        swap_button(page, 'Swap ').click()
        expect(page.locator('#dl-confirm')).to_contain_text('PARK')
        confirm(page)
        wait_ok_toast(page, 'for PARK')
        sel, _ = last_tx_from(addr)
        assert sel == '0x302aebe1', sel  # swapWithPermit
        got = tok(PARKT, addr) - park_before
        assert tok(WOW, addr) == rest - part and got >= swq * 98 // 100, (got, swq)
        step(f'swap coin to coin: {dec(part)} WOW -> {dec(got)} PARK (swapWithPermit)')

        # ---- launch a coin with a picture
        ticker = 'E' + ''.join(random.choice('ABCDEFGHJKLMNPQRSTUVWXYZ') for _ in range(4))
        count0 = int(call(park, 'tokenCount()(uint256)'))
        png = make_png()
        assert len(png) > 8192
        pic_path = Path('/tmp/dl-e2e-pic.png')
        pic_path.write_bytes(png)
        page.click('#dl-launch-btn')
        page.fill('#dl-ln-name', 'Such Test ' + ticker[1:])
        page.fill('#dl-ln-sym', ticker.lower())
        expect(page.locator('#dl-ln-sym')).to_have_value(ticker)
        page.fill('#dl-ln-desc', 'Made by the end-to-end test. Very automated. Ünïcödé counts bytes: 🐕')
        expect(page.locator('#dl-ln-desc-c')).to_contain_text(f"{len('Made by the end-to-end test. Very automated. Ünïcödé counts bytes: 🐕'.encode())}/280 bytes")
        page.set_input_files('#dl-ln-pic', str(pic_path))
        expect(page.locator('#dl-ln-pic-h')).to_contain_text('Ready: 64×64', timeout=15000)
        page.fill('#dl-ln-buy', '5')
        expect(page.locator('.dl-preview')).to_contain_text(ticker)
        launch_btn = page.locator('#dl-launch button.dl-go')
        expect(launch_btn).to_have_text(f'Hold to launch {ticker}')
        page.locator('#dl-launch .dl-sheet-b').evaluate('e => e.scrollTop = 0')
        page.screenshot(path=str(SHOTS / 'dl-launch.png'))
        # a quick tap does nothing but explain; holding the button down launches
        launch_btn.click()
        expect(page.locator('#dl-launch .dl-err')).to_contain_text('Press and hold')
        assert page.locator('#dl-confirm[open]').count() == 0
        launch_btn.click(delay=1100)
        expect(page.locator('#dl-confirm')).to_contain_text(f'Launch {ticker}')
        confirm(page)
        show = page.locator('.dl-ls')
        expect(show).to_contain_text(re.compile(f'Launching {ticker}|{ticker} is live'))  # the local chain can confirm at once
        expect(page.locator('#dl-launch')).to_be_hidden()
        page.wait_for_timeout(350)
        page.screenshot(path=str(SHOTS / 'dl-launch-show.png'))
        wait_ok_toast(page, f'Launch {ticker}')
        expect(show).to_contain_text(f'{ticker} is live!')
        page.wait_for_timeout(500)
        page.screenshot(path=str(SHOTS / 'dl-launch-done.png'))
        # the share picture is drawn in the page and offered as a download
        with page.expect_download() as dl:
            show.locator('button.dl-ls-share').click()
        assert dl.value.suggested_filename.endswith('-dogelaunch.png')
        dl.value.save_as(str(SHOTS / 'dl-share-card.png'))
        assert show.locator('a.dl-ls-share--x').get_attribute('href').startswith('https://x.com/intent/post?text=')
        show.locator('button.dl-ls-go').click()
        expect(show).to_have_count(0)
        assert int(call(park, 'tokenCount()(uint256)')) == count0 + 1
        new_tok = call(park, 'tokenAt(uint256)(address)', count0)
        assert call(new_tok, 'symbol()(string)').strip('"') == ticker
        assert tok(new_tok, addr) > 0
        expect(page).to_have_url(re.compile('#c=' + new_tok), timeout=20000)
        expect(page.locator('.dl-coinhead')).to_contain_text(ticker)
        # the picture on chain: checked raster, <= 8192 bytes, and shown in the page from a blob: URL
        info = rpc('eth_call', [{'to': park, 'data': '0x0aae7a6b' + new_tok[2:].lower().rjust(64, '0')}, 'latest'])
        launch_block = int(info[2 + 64 * 6: 2 + 64 * 7], 16)
        logs = rpc('eth_getLogs', [{'address': park, 'fromBlock': hex(launch_block), 'toBlock': hex(launch_block), 'topics': ['0xf315bde97e983345936ab62b51165c1be1d5515401655be4737ccb904f003eaa']}])
        data = bytes.fromhex(logs[-1]['data'][2:])
        off = int.from_bytes(data[96:128], 'big')
        ln = int.from_bytes(data[off:off + 32], 'big')
        img = data[off + 32: off + 32 + ln]
        kind = 'webp' if img[:4] == b'RIFF' and img[8:12] == b'WEBP' else 'jpeg' if img[:3] == b'\xff\xd8\xff' else 'png' if img[:8] == b'\x89PNG\r\n\x1a\n' else '?'
        assert kind != '?' and 0 < ln <= 8192, (kind, ln)
        src = page.locator('.dl-coinhead .dl-pic img').get_attribute('src', timeout=15000)
        assert src and src.startswith('blob:'), src
        step(f'launch {ticker} with a {len(png)} B PNG -> {kind} {ln} B on chain, first buy {dec(tok(new_tok, addr))} {ticker}, coin selected')

        # ---- send DOGE to another address
        page.click('#dl-pill')
        expect(page.locator('#dl-wallet .dl-held')).to_contain_text(ticker, timeout=20000)
        page.wait_for_timeout(600)
        page.screenshot(path=str(SHOTS / 'dl-wallet.png'))
        page.get_by_role('button', name='Send').click()
        page.fill('#dl-sd-amt', '1.5')
        page.fill('#dl-sd-to', to_acct.lower()[:-1] + ('a' if to_acct[-1].lower() != 'a' else 'b'))  # wrong address first
        bad_mixed = to_acct[:2] + to_acct[2:].upper() if to_acct[2:] != to_acct[2:].upper() else to_acct
        page.fill('#dl-sd-to', bad_mixed[:-1] + ('A' if bad_mixed[-1] != 'A' else 'B'))
        expect(page.locator('#dl-wallet button.dl-go')).to_contain_text('typo')
        checksummed = subprocess.run([CAST, 'to-check-sum-address', to_acct], capture_output=True, text=True).stdout.strip()
        page.fill('#dl-sd-to', checksummed)
        before_to = bal(checksummed)
        page.locator('#dl-wallet button.dl-go').click()
        expect(page.locator('#dl-confirm')).to_contain_text(checksummed)
        confirm(page)
        wait_ok_toast(page, 'Send 1.5 DOGE')
        assert bal(checksummed) - before_to == 3 * E18 // 2
        step('send 1.5 DOGE with checksum check -> recipient +1.5 DOGE exactly')

        # ---- back up (words read from the page for the restore step; never photographed)
        close_sheets(page)
        page.click('#dl-pill')
        page.get_by_role('button', name='Back up', exact=True).click()
        type_pin(page, 'dl-bk-pin', PIN)
        page.get_by_role('button', name='Show my 12 words').click()
        expect(page.locator('.dl-words li')).to_have_count(12, timeout=20000)
        words = page.locator('.dl-words li span').all_inner_texts()
        assert len(words) == 12
        page.get_by_role('button', name='I wrote them down').click()
        assert page.locator('.dl-words').count() == 0
        assert json.loads(page.evaluate("localStorage.getItem('dogelaunch.wallet.v1')"))['backedUp'] is True
        step('back up: 12 words shown after the PIN, reminder cleared')

        # ---- lock / unlock (with a wrong PIN first)
        page.get_by_role('button', name='Lock', exact=True).click()
        expect(page.locator('#dl-wallet')).to_contain_text('Unlock your wallet')
        expect(page.locator('#dl-pill')).to_have_class(re.compile('is-locked'))
        page.click('#dl-ul-pin-1')
        page.keyboard.type('4938')
        page.screenshot(path=str(SHOTS / 'dl-unlock.png'))
        for _ in range(4):
            page.keyboard.press('Backspace')
        expect(page.locator('#dl-ul-pin-1')).to_have_value('')
        type_pin(page, 'dl-ul-pin', '000001')
        expect(page.locator('#dl-wallet .dl-err')).to_contain_text('Wrong PIN')
        type_pin(page, 'dl-ul-pin', PIN)
        expect(page.locator('#dl-wallet')).to_contain_text('Your coins', timeout=20000)
        close_sheets(page)
        # locked wallet + swap: the confirm sheet asks for the PIN
        page.click('#dl-pill')
        page.get_by_role('button', name='Lock', exact=True).click()
        close_sheets(page)
        page.goto(url + '#c=' + WOW)
        page.reload()
        page.fill('#dl-pay', '1')
        swap_button(page, 'Swap 1 DOGE for about').click()
        page.screenshot(path=str(SHOTS / 'dl-confirm-locked.png'))
        type_pin(page, 'dl-cf-pin', PIN)
        expect(page.locator('.dl-ok')).to_contain_text('Wallet unlocked')
        before_wow = tok(WOW, addr)
        confirm(page)
        wait_ok_toast(page, 'Swap 1 DOGE')
        assert tok(WOW, addr) > before_wow
        step('lock, wrong PIN refused, unlock; a locked wallet is unlocked in the confirm sheet and the swap goes through')

        # ---- restore from the phrase in a fresh browser
        ctx2 = browser.new_context(viewport={'width': 1280, 'height': 800})
        p2 = ctx2.new_page()
        p2.goto(url)
        p2.click('#dl-pill')
        p2.get_by_role('button', name='Restore from recovery phrase').click()
        p2.fill('#dl-rs-ph', ' '.join(words[:11] + ['abandon' if words[11] != 'abandon' else 'ability']))
        type_pin(p2, 'dl-rs-1', '7391-much-wow')
        p2.fill('#dl-rs-2', '7391-much-wow')
        p2.get_by_role('button', name='Restore wallet').click()
        expect(p2.locator('#dl-rs-ph-h')).to_contain_text('do not form a valid', timeout=5000)
        p2.fill('#dl-rs-ph', ' '.join(words))
        type_pin(p2, 'dl-rs-1', '7391-much-wow')
        p2.fill('#dl-rs-2', '7391-much-wow')
        p2.get_by_role('button', name='Restore wallet').click()
        expect(p2.locator('#dl-wallet')).to_contain_text('Your coins', timeout=20000)
        addr2 = json.loads(p2.evaluate("localStorage.getItem('dogelaunch.wallet.v1')"))['address']
        assert addr2.lower() == addr.lower(), (addr2, addr)
        expect(p2.locator('#dl-wallet .dl-held')).to_contain_text('WOW', timeout=20000)
        ctx2.close()
        step('restore from the 12 words in a fresh browser: same address, same coins (bad checksum refused first)')

        # ---- remove the wallet (type REMOVE)
        page.click('#dl-pill')
        page.get_by_role('button', name='Remove this wallet from this browser').click()
        rm = page.get_by_role('button', name='Remove this wallet', exact=True)
        expect(rm).to_be_disabled()
        page.fill('#dl-rm', 'REMOVE')
        rm.click()
        assert page.evaluate("localStorage.getItem('dogelaunch.wallet.v1')") is None
        expect(page.locator('#dl-wallet')).to_contain_text('Create a wallet here')
        close_sheets(page)
        step('remove: needs REMOVE typed, then the vault is gone from localStorage')
        assert not [e for e in errors if 'favicon' not in e], errors
        ctx.close()

        # ---- use my own wallet (fake EIP-1193 provider backed by an anvil dev key), permit through eth_signTypedData_v4
        for acct, no_typed in ((ext_acct, 'false'), (ext_acct2, 'true')):
            c3 = browser.new_context(viewport={'width': 1280, 'height': 800})
            c3.add_init_script(FAKE_WALLET.replace('%ACCOUNT%', acct).replace('%NO_TYPED%', no_typed))
            p3 = c3.new_page()
            errs3 = []
            p3.on('pageerror', lambda e: errs3.append(str(e)))
            p3.goto(url + '#c=' + WOW)
            p3.click('#dl-pill')
            p3.get_by_role('button', name='Test Wallet').click()
            expect(p3.locator('#dl-wallet')).to_contain_text('Your coins', timeout=20000)
            close_sheets(p3)
            w0 = tok(WOW, acct)
            p3.fill('#dl-pay', '3')
            swap_button(p3, 'Swap 3 DOGE for about').click()
            expect(p3.locator('#dl-confirm')).to_contain_text('Test Wallet')
            confirm(p3)
            wait_ok_toast(p3, 'Swap 3 DOGE')
            w1 = tok(WOW, acct)
            assert w1 > w0
            p3.click('.dl-flip')
            sellamt = (w1 - w0) // 2
            d0 = bal(acct)
            p3.fill('#dl-pay', dec(sellamt))
            swap_button(p3, 'Swap ').click()
            confirm(p3)
            wait_ok_toast(p3, 'Swap ', timeout=60000)
            p3.wait_for_timeout(500)
            sel, _ = last_tx_from(acct)
            calls = p3.evaluate('window.__fakeCalls')
            assert tok(WOW, acct) == w1 - sellamt and bal(acct) > d0 - 10 ** 16
            if no_typed == 'false':
                assert 'eth_signTypedData_v4' in calls and sel == '0x4600ab97', (sel, calls)
                step('own wallet (EIP-6963 fake provider): buy, then sell with an eth_signTypedData_v4 permit (sellWithPermit)')
            else:
                assert sel == '0x92cdbac5', sel  # plain sell after approve
                assert allowance(WOW, acct, park) == 0
                step('own wallet that refuses typed data: falls back to approve exactly + sell (allowance back to 0)')
            assert not errs3, errs3
            c3.close()

        # ---- setup route: deploy a Park with the own-wallet path and get the config lines
        c4 = browser.new_context(viewport={'width': 1280, 'height': 800})
        c4.add_init_script(FAKE_WALLET.replace('%ACCOUNT%', ext_acct).replace('%NO_TYPED%', 'false'))
        p4 = c4.new_page()
        p4.goto(f'{BASE}?dev#setup')
        expect(p4.locator('.dl-setup')).to_contain_text('Set up DogeLaunch')
        p4.click('#dl-pill')
        p4.get_by_role('button', name='Test Wallet').click()
        close_sheets(p4)
        p4.fill('#dl-su-fee', '301')
        expect(p4.locator('#dl-su-go')).to_contain_text('FEE_BPS must be')
        p4.fill('#dl-su-fee', '100')
        p4.click('#dl-su-go')
        confirm(p4)
        expect(p4.locator('#dl-su-lines')).to_contain_text('deployBlock', timeout=30000)
        lines = p4.locator('#dl-su-lines').inner_text()
        new_park = lines.split("'")[1]
        assert len(rpc('eth_getCode', [new_park, 'latest'])) > 1000
        assert int(call(new_park, 'VIRTUAL_DOGE()(uint256)')) == 1000 * E18 and int(call(new_park, 'FEE_BPS()(uint256)')) == 100
        c4.close()
        step(f'#setup: deployed a Park ({new_park}, 1000 DOGE, 100 bps) and printed the config lines')

        # ---- closed state (the shipped config.js has park: '')
        c5 = browser.new_context(viewport={'width': 1280, 'height': 800})
        p5 = c5.new_page()
        # the live site's config.js now names the real Park, so serve an empty one for this check
        p5.route('**/config.js*', lambda r: r.fulfill(content_type='text/javascript', body="window.DOGELAUNCH_CONFIG = { park: '' };"))
        p5.goto(BASE)
        expect(p5.locator('#dl-closed')).to_be_visible()
        expect(p5.locator('#dl-closed')).to_contain_text('Opening soon on the DogeOS testnet')
        assert p5.locator('#dl-closed a').get_attribute('href') == '../'
        p5.wait_for_timeout(300)
        p5.screenshot(path=str(SHOTS / 'dl-closed.png'))
        # ?dev is ignored on another host name: localhost.localdomain style hosts are not localhost
        c5.close()
        step('closed state with park: \'\' (no ?dev): dimmed screen, "Opening soon", link back to ../')

        # ---- phone screens and reduced motion
        c6 = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        p6 = c6.new_page()
        p6.goto(url + '#c=' + WOW)
        expect(p6.locator('#dl-rows li').first).to_be_visible(timeout=20000)
        p6.wait_for_timeout(800)
        p6.screenshot(path=str(SHOTS / 'dl-phone-coins.png'))
        p6.locator('.dl-tabbar button', has_text='Chart').click()
        p6.wait_for_timeout(500)
        p6.screenshot(path=str(SHOTS / 'dl-phone-chart.png'))
        p6.locator('.dl-tabbar button', has_text='Swap').click()
        p6.fill('#dl-pay', '2')
        p6.wait_for_timeout(1200)
        p6.screenshot(path=str(SHOTS / 'dl-phone-swap.png'))
        p6.locator('.dl-tabbar button', has_text='Wallet').click()
        expect(p6.locator('#dl-wallet')).to_be_visible()
        p6.wait_for_timeout(400)
        p6.screenshot(path=str(SHOTS / 'dl-phone-wallet.png'))
        close_sheets(p6)
        p6.goto(BASE.replace('/dogelaunch/', '/dogeswap/'))
        p6.wait_for_url(re.compile(r'/dogelaunch/#swap$'), timeout=10000)
        c6.close()
        step('phone 390 px: Coins, Chart, Swap, Wallet tabs; /os/dogeswap/ sends to #swap')
        c7 = browser.new_context(viewport={'width': 1280, 'height': 800}, reduced_motion='reduce')
        p7 = c7.new_page()
        p7.goto(url + '#c=' + PARKT)
        expect(p7.locator('.dl-coinhead')).to_contain_text('Doge Park', timeout=20000)
        dur = p7.evaluate("getComputedStyle(document.querySelector('.dl-launch')).transitionDuration")
        assert dur in ('0s', '1e-05s'), dur
        p7.wait_for_timeout(800)
        p7.screenshot(path=str(SHOTS / 'dl-reduced-motion.png'))
        step('reduced motion: no transitions or animations')
        # the network stops answering: the status says so, the app keeps retrying, then recovers
        p7.route('http://127.0.0.1:8545/**', lambda r: r.abort())
        expect(p7.locator('#dl-status')).to_contain_text('not answering', timeout=20000)
        expect(p7.locator('#dl-status')).to_have_class(re.compile('is-down'))
        p7.unroute('http://127.0.0.1:8545/**')
        expect(p7.locator('#dl-status')).to_contain_text('test coins, no value', timeout=40000)
        c7.close()
        step('RPC down: "The network is not answering", retries with backoff, recovers by itself')
        browser.close()

    print(f'\nDogeLaunch e2e: {len(passed)} steps passed.')


if __name__ == '__main__':
    main()
