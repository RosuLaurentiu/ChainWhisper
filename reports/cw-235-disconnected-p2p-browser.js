async page => {
  const origin = new URL(page.url()).origin;
  const fail = text => { throw Error(text); };
  const errorMessages = [];
  let blockedRequests = 0;
  page.on('pageerror', error => errorMessages.push(error.message));
  await page.context().route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blockedRequests++;
    return route.abort();
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const body = () => page.locator('body').innerText();
  const walletNotice = page.locator('.wallet-needed-notice');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/trades');
  await walletNotice.getByRole('button', { name: 'Connect wallet', exact: true }).waitFor();
  const title = await page.title();
  const marker = await page.evaluate(async () => (await fetch('/CW235_BUILD_IDENTITY.json')).json());
  if (title !== 'Trading | ChainWhisper' || marker.releaseSha256 !== '978da076b7d72c1c1405e36c475046032d525d5748afa175308cb43e48886c2a') {
    fail('Wrong P2P build or page');
  }
  const offerState = await walletNotice.innerText();
  const noFalseEmpty = !/\b(?:0 offers|no offers (?:available|found)|available:\s*0)\b/i.test(await body());
  if (!offerState.includes('Connect your wallet to use P2P.') ||
      await walletNotice.getByRole('button', { name: 'Connect wallet', exact: true }).count() !== 1 ||
      !noFalseEmpty) fail('Offers must ask for one connection and suppress unverified counts');

  await walletNotice.getByRole('button', { name: 'Connect wallet', exact: true }).click();
  const needsExtension = page.getByText('MetaMask or CipherTrade is required to continue.', { exact: true });
  await needsExtension.waitFor();
  const connectResult = await needsExtension.innerText();

  await button('Open trade').click();
  await page.getByText('Paste a shared offer link', { exact: true }).waitFor();
  const openLinkRoute = new URL(page.url()).pathname;

  await button('Create').click();
  await page.getByText('Connect wallet to continue', { exact: true }).waitFor();
  if (await button('Create offer').isEnabled()) fail('Disconnected Create can submit');
  const createBalances = (await body()).split('\n').filter(line => line.startsWith('Available:'));
  if (!createBalances.length || createBalances.some(line => !line.startsWith('Available: --'))) fail('Disconnected balances must remain unknown');

  await button('My trades').click();
  const myTradesNotice = await page.getByText('Connect your trading wallet', { exact: true }).innerText();
  if (await button('Connect MetaMask or CipherTrade').count() !== 1) fail('My trades has no single wallet connection path');
  if (errorMessages.length !== 0) fail('Application exceptions: ' + errorMessages.join(' | '));

  return { releaseSha256: marker.releaseSha256, width: 1440, height: 900, title,
    offers: { walletNotice: offerState.split('\n')[0], scopedConnectionButtons: 1, noFalseEmpty },
    connectResult, shareLinkOpensWithoutWallet: true, openLinkRoute,
    create: { blockedWhileDisconnected: true, balancesShownAsUnknown: createBalances },
    myTrades: { walletNotice: myTradesNotice, walletConnectionButtons: 1 },
    blockedExternalRequests: blockedRequests, uncaughtAppErrors: errorMessages.length,
    connectedWallet: false, releaseAdmission: false };
}
