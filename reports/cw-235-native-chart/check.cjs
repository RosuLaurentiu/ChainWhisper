'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const marker = '017c1b224e913ad9ba192e92b487b8e4ddc3f720d8c8dc883f802e255e5a333e';
const index = '1d49fe1e2d6db01c360c7508feb514b0f9062b9c90ce43a35335c1180c822598';
const host = 'http://127.0.0.1:48183';
const viewport = {width: 1440, height: 960};
const recorder = '0xf9c4203732ecddb219ae348fc1adc5b21c402332';

async function main(app, root, screenshot) {
  const modules = (...names) => path.join(app, 'node_modules', ...names);
  const {preview} = await import(pathToFileURL(modules('vite/dist/node/index.js')).href);
  const {chromium} = require(modules('playwright'));
  const {Interface} = require(modules('ethers'));
  const evidence = path.join(root, 'ChainWhisper Contracts V2/validation/reports/cw-222-cw233-recorders');
  const recordProof = fs.readFileSync(path.join(evidence, 'cw-233-price-cold-audit.json'));
  assert.equal(sha(recordProof), 'dbdd15d74fc38e9fa250a780b6a6e0d00f9ab36478a13397e9b2ce3162a72943');
  const recorded = JSON.parse(recordProof).receipts.find(row => row.action === 'record');
  assert(recorded.dayRecorded && recorded.priceE18 === '1001000000000000000');
  const recorderArtifact = fs.readFileSync(path.join(evidence, 'native-five-recorders-1/worker-inputs/recorder-build/ChainWhisperDailyPoolPrice.json'));
  assert.equal(sha(recorderArtifact), 'ef703e2651089a7250cfb9221206d716795d556f910968f0937a2f9fbbc0a3ae');
  const recorderApi = new Interface(JSON.parse(recorderArtifact).abi);
  const dist = path.join(app, '.tmp/cw235-desktop-attachment');
  const server = await preview({
    root: app, configFile: false, build: {outDir: dist},
    preview: {host: '127.0.0.1', port: 48183, strictPort: true}
  });
  let browser;
  try {
    const bytes = async route => Buffer.from(await (await fetch(host + route)).arrayBuffer());
    assert.equal(sha(await bytes('/index.html')), index);
    const built = await bytes('/CW235_BUILD_IDENTITY.json');
    assert.equal(sha(built), marker);
    const identity = JSON.parse(built);
    assert.equal(identity.dex.graph, 'ce0ed1021eb174ff07e651564200ae5962ea1c449ac0293cbbadb0aceba086c5');
    assert.equal(identity.releaseAdmission, false);
    browser = await chromium.launch({headless: true});
    const page = await browser.newPage({viewport});
    const errors = [], warnings = [], traffic = {recorderDayPages: 0, requestsToRecorder: 0};
    page.on('pageerror', error => errors.push(error.message.slice(0, 250)));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 250));
      if (message.type() === 'warning') warnings.push(message.text().slice(0, 250));
    });
    const daySelector = recorderApi.getFunction('getDays').selector;
    const dayCalls = request => {
      if (request.url() !== 'https://testnet.coti.io/rpc' || request.method() !== 'POST') return [];
      const body = request.postDataJSON();
      return (Array.isArray(body) ? body : [body]).filter(call => call?.method === 'eth_call' &&
        String(call?.params?.[0]?.to).toLowerCase() === recorder);
    };
    page.on('request', request => {
      for (const call of dayCalls(request)) {
        traffic.requestsToRecorder++;
        if (call.params[0].data?.startsWith(daySelector)) traffic.recorderDayPages++;
      }
    });
    await page.goto(host + '/dex', {waitUntil: 'domcontentloaded'});
    assert.equal(new URL(page.url()).pathname, '/dex');
    await page.getByLabel('Selected displayed pair BCN and HBR').click();
    const resolved = page.waitForResponse(response => response.ok() &&
      dayCalls(response.request()).some(call => call.params[0].data?.startsWith(daySelector)), {timeout: 26000});
    await page.getByLabel('Quote token', {exact: true}).selectOption('EMBR');
    await page.getByLabel('Selected displayed pair BCN and EMBR').waitFor();
    await page.keyboard.press('Escape');
    const chart = page.getByRole('region', {name: 'DEX daily sampled price history'});
    await chart.waitFor();
    const point = chart.getByRole('img', {name: /Live, not saved.*sample 0\.999001/});
    try { await point.waitFor({timeout: 26000}); }
    catch {
      const observed = (await chart.innerText()).slice(0, 800);
      throw new Error(`The checked current chart point was absent. ${observed} | RPC ${JSON.stringify(traffic)} | console ${JSON.stringify({errors, warnings})}`);
    }
    const initial = await point.getAttribute('aria-label');
    const response = await resolved;
    const requestId = dayCalls(response.request()).find(call => call.params[0].data?.startsWith(daySelector)).id;
    const content = await response.json();
    const reply = (Array.isArray(content) ? content : [content]).find(row => row.id === requestId);
    assert(typeof reply?.result === 'string' && !reply.error);
    const [dayPage] = recorderApi.decodeFunctionResult('getDays', reply.result);
    const exactDay = dayPage.find(row => String(row.day) === recorded.day);
    assert(exactDay?.present && String(exactDay.observation.priceE18) === recorded.priceE18 &&
      String(exactDay.observation.sampledBlock) === '10917217' && String(exactDay.recordedBlock) === recorded.head.number);
    await page.getByRole('button', {name: 'Reverse price display to 1 EMBR priced in BCN'}).click();
    const reversedPoint = chart.getByRole('img', {name: /Live, not saved.*sample 1\.001/});
    await reversedPoint.waitFor();
    const reversed = await reversedPoint.getAttribute('aria-label');
    await chart.getByRole('button', {name: 'Price data', exact: true}).click();
    const details = chart.getByRole('region', {name: 'Price data', exact: true});
    await details.waitFor();
    assert.match(await details.innerText(), /current UTC day updates from the live price/);
    assert(!(await page.locator('vite-error-overlay').count()));
    assert(traffic.recorderDayPages > 0, 'No public price history page reached the exact recorder');
    assert.deepEqual(errors, [], 'Browser errors');
    await page.screenshot({path: screenshot});
    return {schema: 'CW235_TESTNET_RECORDED_PRICE_DESKTOP_V1', sourceCommit: 'd25346d345501265a2a19f390d256cc67d4e8b3c',
      indexSha256: index, desktopMarkerSha256: marker, dexGraph: identity.dex.graph, source: recorder,
      url: page.url(), title: await page.title(), viewport, pair: ['BCN', 'EMBR'], initial, reversed,
      traffic, consoleErrors: errors.length, consoleWarnings: warnings.length, screenshotSha256: sha(fs.readFileSync(screenshot)),
      sameDayRecorderReadVerified: true, sameDayCheckedCurrentPointRendered: true, includedAsCompletedDay: false,
      recordBlock: recorded.head.number, recordedPriceE18: recorded.priceE18, connectedWallet: false, releaseAdmission: false};
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
  }
}

if (require.main === module) {
  const [app, root, screenshot] = process.argv.slice(2);
  assert([app, root, screenshot].every(value => value && path.isAbsolute(value)));
  main(app, root, screenshot).then(result => console.log(JSON.stringify(result, null, 2)), error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
