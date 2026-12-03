'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {existsSync} = require('node:fs');
const {createServer} = require('node:http');
const {extname} = require('node:path');
const {once} = require('node:events');
const {parseArgs} = require('node:util');
const {chromium, expect} = require('@playwright/test');
const {fileDigests, readStaticFiles} = require('./prepare-pages-static-site.cjs');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const surfaces = [
  ['/', '.landing-shell'],
  ['/chat', '.app-shell-chat'],
  ['/dex', '.app-shell-dex-v2'],
  ['/dex/positions', '.app-shell-dex-v2'],
  ['/otc/desk', '.standalone-trades-shell'],
  ['/otc/orders', '.standalone-trades-shell'],
  ['/portal', '.swap-page-shell'],
  ['/tvl', '.treasury-shell'],
];
const routes = new Set(surfaces.map(([route]) => route));
const contentTypes = {
  '.html':'text/html;charset=utf-8', '.js':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png',
  '.webp':'image/webp', '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2',
};

async function checkWalletNavigation(page, origin) {
  const owner = '0x1111111111111111111111111111111111111111';
  await page.addInitScript(({account, chainId}) => {
    let connected = false;
    const listeners = new Set();
    const methods = [];
    globalThis.cwTestWallet = {
      methods,
      revoke() {
        connected = false;
        listeners.forEach(listener => listener([]));
      },
    };
    Object.defineProperty(globalThis, 'ethereum', {value: {
      isMetaMask: true,
      request: async ({method, params}) => {
        const snapMethod = method === 'wallet_invokeSnap' ? params?.request?.method : undefined;
        methods.push(snapMethod ?? method);
        switch (method) {
          case 'eth_requestAccounts':
            connected = true;
            return [account];
          case 'eth_accounts': return connected ? [account] : [];
          case 'eth_chainId': return chainId;
          case 'eth_getBalance': return '0x0';
          case 'net_version': return String(Number.parseInt(chainId, 16));
          case 'wallet_getSnaps': return {'npm:@coti-io/coti-snap':{id:'npm:@coti-io/coti-snap', version:'1.0.54'}};
          case 'wallet_invokeSnap':
            if (snapMethod === 'connect-to-wallet') return true;
            if (snapMethod === 'has-aes-key') return false;
            break;
          case 'wallet_requestPermissions': return [{parentCapability:'eth_accounts', caveats:[]}];
        }
        throw Object.assign(new Error('Unavailable in the wallet fixture'), {code: 4200});
      },
      on(event, listener) { if (event === 'accountsChanged') listeners.add(listener); },
      removeListener(event, listener) { if (event === 'accountsChanged') listeners.delete(listener); },
    }});
  }, {account: owner, chainId: '0x6c11a0'});

  await page.setViewportSize({width:1440, height:900});
  page.setDefaultTimeout(7500);
  await page.goto(origin + '/chat');
  await page.getByRole('button', {name:'Connect MetaMask or CipherTrade'}).click();
  const wallet = page.getByRole('button', {name:'Copy wallet address (' + owner + ')', exact:true});
  await expect(wallet).toBeVisible();
  await expect(page.getByText('Add COTI Testnet funds for gas, then try unlocking privacy again.')).toBeVisible();
  const navigation = page.getByRole('navigation', {name:'ChainWhisper apps'});
  await navigation.getByRole('button', {name:'Trading', exact:true}).press('Enter');
  const trading = page.getByRole('navigation', {name:'Trading product'});
  const dex = trading.getByRole('button', {name:'DEX', exact:true});
  await expect(dex).toBeVisible();
  if (new URL(page.url()).pathname !== '/dex') await dex.press('Enter');
  await expect(page.locator('.app-shell-dex-v2')).toBeVisible();
  await expect(wallet).toBeVisible();
  await trading.getByRole('button', {name:'P2P', exact:true}).press('Enter');
  await expect(page.locator('.standalone-trades-shell')).toBeVisible();
  await expect(wallet).toBeVisible();
  await page.evaluate(() => globalThis.cwTestWallet.revoke());
  await expect(page.getByRole('button', {name:'Connect MetaMask or CipherTrade'})).toBeVisible();
  const methods = await page.evaluate(() => globalThis.cwTestWallet.methods);
  assert(methods.includes('eth_requestAccounts'), 'Wallet connection was not exercised');
  assert(!methods.some(method => /sign|sendTransaction/i.test(method)), 'Unexpected request to sign or send');
  return ['connect in Chat', 'show the unfunded wallet state', 'retain wallet in DEX and P2P', 'revoke account access'];
}

async function main({build, 'build-sha256': expected, brave}) {
  assert(build && /^[a-f0-9]{64}$/.test(expected ?? ''), 'Pass --build and --build-sha256 from the reviewed Pages rehearsal.');
  const files = readStaticFiles(build);
  const buildSha256 = sha(JSON.stringify(fileDigests(files, [...files.keys()].sort())));
  assert.equal(buildSha256, expected, 'App build digest differs from the reviewed release');
  const marker = files.get('CW235_BUILD_IDENTITY.json');
  assert(marker && files.has('index.html') && !files.has('DEX_BUILD_IDENTITY.json'), 'Combined App marker missing');
  const {releaseSha256, ...identity} = JSON.parse(marker);
  assert.equal(identity.schema, 'CW235_DESKTOP_CANDIDATE_V1');
  assert.equal(identity.network, 'cotiTestnet');
  assert.equal(identity.dex?.chainId, '7082400');
  assert(identity.p2p && identity.chat && sha(JSON.stringify(identity)) === releaseSha256, 'Combined App marker changed');
  assert(brave && existsSync(brave), 'Pass --brave with the Brave executable path.');

  const server = createServer((request, response) => {
    if (request.method !== 'GET') return response.writeHead(405).end();
    const route = request.url.split('?')[0];
    const name = routes.has(route) ? 'index.html' : route.slice(1);
    const bytes = files.get(name);
    if (!bytes) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(name)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    }).end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({executablePath: brave, headless: true});
    try {
      const context = await browser.newContext({serviceWorkers: 'block'});
      await context.route('**/*', route => {
        const request = route.request();
        return new URL(request.url()).origin === origin && request.method() === 'GET'
          ? route.continue()
          : route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const checked = [];
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        await page.setViewportSize({width, height});
        for (const [route, shell] of surfaces) {
          const response = await page.goto(origin + route);
          assert.equal(response.status(), 200, route);
          assert.equal(sha(await response.body()), sha(files.get('index.html')), route);
          await expect(page.locator(shell)).toBeVisible();
          assert.equal(new URL(page.url()).pathname, route);
          const state = await page.evaluate(async () => ({
            brave: await globalThis.navigator.brave?.isBrave(),
            walletInjected: typeof globalThis.ethereum !== 'undefined',
            privateReads: JSON.parse(globalThis.document.documentElement.getAttribute('data-coti-read-view') ?? '{}').privateReadsEnabled,
            overflow: globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
          }));
          assert.equal(state.brave, true);
          assert.equal(state.walletInjected, false);
          assert.notEqual(state.privateReads, true);
          assert(state.overflow <= 4, 'Page overflows at ' + route + ' (' + width + 'px)');
          checked.push({route, width});
        }
      }
      const walletChecks = await checkWalletNavigation(page, origin).catch(async error => {
        const methods = await page.evaluate(() => globalThis.cwTestWallet?.methods);
        throw new Error(error.message + '\nWallet fixture methods: ' + JSON.stringify(methods));
      });
      assert.deepEqual(errors, [], 'Browser errors');
      console.log(JSON.stringify({kind:'CW235_OFFLINE_BRAVE_RELEASE_CHECK', buildSha256, releaseSha256,
        markerSha256:sha(marker), buildFiles:files.size, checked, walletChecks, transactionsSent:0}));
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
}

if (require.main === module) {
  const {values} = parseArgs({options:{
    build:{type:'string'}, 'build-sha256':{type:'string'},
    brave:{type:'string', default:process.env.CW_TEST_BRAVE ?? 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe'},
  }});
  main(values).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
