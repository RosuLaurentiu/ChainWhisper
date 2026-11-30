import { expect, test, type Page } from '@playwright/test';
import { installPortalOwner } from './fixtures/portal-owner';

const expectNoHorizontalOverflow = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(4);
};

const mockTreasurySources = async (page: Page) => {
  const snapshot = (day: number, capturedAt: string, cotiInPool: string, activeGcoti: string) => ({
    capturedAt,
    capturedAtUnix: Math.floor(Date.parse(capturedAt) / 1000),
    day,
    normalized: {
      activeGcoti,
      cotiInPool,
      maxApy: '20.5',
      maxBoostApy: '20.5',
      maxTotalApy: '41'
    },
    onchain: null,
    raw: {},
    scaled: {},
    source: 'browser-test'
  });

  await page.route('**/snapshots.json', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify([
        snapshot(20260725, '2026-07-25T00:00:00.000Z', '408000000', '151000000'),
        snapshot(20260726, '2026-07-26T00:00:00.000Z', '409000000', '152000000')
      ])
    });
  });
  await page.route('https://treasury-app.coti.io/**', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        totalCotiInPool: '410000000',
        totalActiveGCoti: '153000000',
        maxApy: '20.4',
        maxBoostApy: '20.4',
        maxTotalApy: '40.8'
      })
    });
  });
  await page.route('https://mainnet.coti.io/**', (route) => route.abort());
  await page.route('https://mainnet.cotiscan.io/api/v2/**', (route) => route.abort());
};

test.describe('modern effects', () => {
  test('uses semantic motion tokens while keeping the shared header stationary', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 950 });
    await page.goto('/');

    const motion = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const route = document.querySelector<HTMLElement>('.landing-shell');
      const header = document.querySelector<HTMLElement>('.top-header');
      const homeShell = document.querySelector<HTMLElement>('.app-shell-landing');
      const firstSection = route?.firstElementChild as HTMLElement | null;
      return {
        press: root.getPropertyValue('--motion-press').trim(),
        hover: root.getPropertyValue('--motion-hover').trim(),
        enter: root.getPropertyValue('--motion-enter').trim(),
        feedback: root.getPropertyValue('--motion-feedback').trim(),
        scrollbarThumb: root.getPropertyValue('--scrollbar-thumb').trim(),
        scrollbarTrack: root.getPropertyValue('--scrollbar-track').trim(),
        documentCanScroll:
          document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
        homeCanScroll: route ? route.scrollHeight > route.clientHeight + 1 : false,
        homeOverflow: homeShell ? getComputedStyle(homeShell).overflow : '',
        routeOverflow: route ? getComputedStyle(route).overflowY : '',
        routeTop: route ? Math.round(route.getBoundingClientRect().top) : -1,
        routeRight: route ? Math.round(route.getBoundingClientRect().right) : -1,
        viewportWidth: document.body.clientWidth,
        headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : -2,
        routeAnimation: route ? getComputedStyle(route).animationName : '',
        sectionAnimation: firstSection ? getComputedStyle(firstSection).animationName : '',
        headerAnimation: header ? getComputedStyle(header).animationName : ''
      };
    });

    expect(motion).toEqual({
      press: '80ms',
      hover: '150ms',
      enter: '180ms',
      feedback: '220ms',
      scrollbarThumb: '#42454f',
      scrollbarTrack: '#08090b',
      documentCanScroll: false,
      homeCanScroll: true,
      homeOverflow: 'hidden',
      routeOverflow: 'auto',
      routeTop: motion.headerBottom,
      routeRight: motion.viewportWidth,
      viewportWidth: motion.viewportWidth,
      headerBottom: motion.headerBottom,
      routeAnimation: 'cw-route-chrome-enter',
      sectionAnimation: 'cw-route-enter',
      headerAnimation: 'none'
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileScrollBoundary = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('.top-header');
      const route = document.querySelector<HTMLElement>('.landing-shell');
      return {
        documentCanScroll:
          document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
        routeCanScroll: route ? route.scrollHeight > route.clientHeight + 1 : false,
        routeTop: route ? Math.round(route.getBoundingClientRect().top) : -1,
        routeRight: route ? Math.round(route.getBoundingClientRect().right) : -1,
        headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : -2,
        viewportWidth: document.body.clientWidth
      };
    });

    expect(mobileScrollBoundary).toEqual({
      documentCanScroll: false,
      routeCanScroll: true,
      routeTop: mobileScrollBoundary.headerBottom,
      routeRight: mobileScrollBoundary.viewportWidth,
      headerBottom: mobileScrollBoundary.headerBottom,
      viewportWidth: mobileScrollBoundary.viewportWidth
    });
  });

  test('animates mobile token selection and privacy direction feedback without overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installPortalOwner(page);
    await page.goto('/portal');
    await page.getByRole('button', { name: 'Connect MetaMask or CipherTrade', exact: true }).click();

    const picker = page.locator('.privacy-mobile-token-picker > button');
    await expect(picker).toContainText('COTI / p.COTI');
    await picker.click();

    const menu = page.getByRole('menu', { name: 'Select a privacy token pair' });
    await expect(menu).toBeVisible();
    expect(await menu.evaluate((element) => getComputedStyle(element).animationName)).toBe('cw-popover-enter');

    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    const swapCard = page.locator('.swap-card');
    await swapCard.getByRole('button', { name: 'To public', exact: true }).click();
    const directionFeedback = await swapCard.evaluate((element) => {
      const icon = element.querySelector<SVGElement>('.swap-route-chip svg');
      const payPanel = element.querySelector<HTMLElement>('.swap-flow > .swap-asset-panel:first-child');
      return {
        iconTransform: icon ? getComputedStyle(icon).transform : '',
        payAnimation: payPanel ? getComputedStyle(payPanel).animationName : ''
      };
    });

    expect(directionFeedback.iconTransform).not.toBe('none');
    expect(directionFeedback.payAnimation).toBe('cw-privacy-pay-emphasis');
    await expectNoHorizontalOverflow(page);
  });

  // CW-170 recorded that the To public card was 28 px taller than a 390x844 viewport. CW-199 made the card
  // compact, so the action is in view without scroll.
  test('fits the mobile privacy direction card without vertical scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installPortalOwner(page);
    await page.goto('/portal');
    await page.getByRole('button', { name: 'Connect MetaMask or CipherTrade', exact: true }).click();
    await page.locator('.swap-card').getByRole('button', { name: 'To public', exact: true }).click();

    const mobileFit = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('.swap-page-shell');
      const routeButton = document.querySelector<HTMLElement>('.swap-route-chip');
      const outputHead = document.querySelector<HTMLElement>('.swap-asset-panel-output .swap-panel-head');
      const action = document.querySelector<HTMLElement>('.swap-action-btn');
      // This fixture cannot verify the bridge, so an error line can show under the action at any moment.
      // The card must fit without that line; the action must stay in view with it.
      const errorLines = Array.from(document.querySelectorAll<HTMLElement>('.swap-card .swap-error-row'))
        .reduce((height, row) => height + row.getBoundingClientRect().height + 8, 0);
      return {
        shellFits: shell ? shell.scrollHeight - errorLines <= shell.clientHeight + 1 : false,
        outputClearsDirectionButton:
          routeButton && outputHead
            ? outputHead.getBoundingClientRect().top >= routeButton.getBoundingClientRect().bottom
            : false,
        actionVisible:
          action
            ? action.getBoundingClientRect().bottom <= window.innerHeight
            : false
      };
    });

    expect(mobileFit).toEqual({
      shellFits: true,
      outputClearsDirectionButton: true,
      actionVisible: true
    });
    await expectNoHorizontalOverflow(page);
  });

  test('fits the inline Privacy Portal workspace on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installPortalOwner(page);
    await page.goto('/portal');
    await page.getByRole('button', { name: 'Connect MetaMask or CipherTrade', exact: true }).click();

    await expect(page.locator('.swap-action-btn')).toBeVisible();
    await expect(page.locator('.privacy-token-list > button.active')).toContainText('COTI / p.COTI');

    const layout = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('.swap-page-shell');
      const heading = document.querySelector<HTMLElement>('.swap-page-title');
      const flow = document.querySelector<HTMLElement>('.swap-flow');
      const pay = document.querySelector<HTMLElement>('.swap-flow > .swap-asset-panel:first-child');
      const receive = document.querySelector<HTMLElement>('.swap-flow > .swap-asset-panel-output');
      const action = document.querySelector<HTMLElement>('.swap-action-btn');
      const headingRect = heading?.getBoundingClientRect();
      const payRect = pay?.getBoundingClientRect();
      const receiveRect = receive?.getBoundingClientRect();
      return {
        shellFits: shell ? shell.scrollHeight <= shell.clientHeight + 1 : false,
        semanticHeadingVisuallyHidden:
          headingRect ? headingRect.width <= 1 && headingRect.height <= 1 : false,
        flowColumns: flow ? getComputedStyle(flow).gridTemplateColumns.split(' ').length : 0,
        panelsStacked:
          payRect && receiveRect
            ? receiveRect.top >= payRect.bottom - 2 && Math.abs(payRect.left - receiveRect.left) <= 2
            : false,
        actionVisible: action ? action.getBoundingClientRect().bottom <= window.innerHeight : false
      };
    });

    expect(layout).toEqual({
      shellFits: true,
      semanticHeadingVisuallyHidden: true,
      flowColumns: 1,
      panelsStacked: true,
      actionVisible: true
    });
    await expectNoHorizontalOverflow(page);
  });

  test('keeps Private TVL verification states readable without animating financial values', async ({ page }) => {
    await mockTreasurySources(page);
    await page.goto('/treasury');
    const unavailable = page.getByRole('heading', { name: 'Private TVL is temporarily unavailable', exact: true });
    await expect(unavailable).toBeVisible();
    await expect(page.getByText('No estimates shown', { exact: true })).toBeVisible();
    expect(await page.locator('.treasury-readiness-grid').evaluate(element => getComputedStyle(element).animationName)).toBe('none');
    const boundary = await page.locator('.treasury-shell').evaluate(element => ({
      overflow: getComputedStyle(element).overflowY,
      top: Math.round(element.getBoundingClientRect().top),
      headerBottom: Math.round(document.querySelector('.top-header')!.getBoundingClientRect().bottom)
    }));
    expect(boundary.overflow).toBe('auto');
    expect(boundary.top).toBe(boundary.headerBottom);
    await page.getByRole('button', { name: 'Retry verification' }).click();
    await expect(unavailable).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
  test('resolves nonessential movement immediately for reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');

    const reducedMotion = await page.evaluate(() => {
      const route = document.querySelector<HTMLElement>('.landing-shell');
      const orbit = document.querySelector<HTMLElement>('.landing-brand-orbit-dot');
      return {
        routeDuration: route ? Number.parseFloat(getComputedStyle(route).animationDuration) : 1,
        orbitIterations: orbit ? getComputedStyle(orbit).animationIterationCount : ''
      };
    });

    expect(reducedMotion.routeDuration).toBeLessThanOrEqual(0.001);
    expect(reducedMotion.orbitIterations).toBe('1');
  });
});


