import {Page, expect} from '@playwright/test';
import {CALLING_SELECTORS, AWAIT_TIMEOUT, REGISTRATION_TIMEOUT} from '../constants';
import {isMobiusWsMode} from '../test-data';

export type DiscoveredMobiusUrls = {primary: string[]; backup: string[]};

export const registerLine = async (page: Page): Promise<void> => {
  await page.locator(CALLING_SELECTORS.REGISTER_BTN).click({timeout: AWAIT_TIMEOUT});
  await expect(page.locator(CALLING_SELECTORS.REGISTRATION_STATUS)).toContainText(
    'Registered, deviceId:',
    {
      timeout: REGISTRATION_TIMEOUT,
    }
  );
};

export const verifyLineRegistered = async (page: Page): Promise<void> => {
  await expect(page.locator(CALLING_SELECTORS.REGISTRATION_STATUS)).toContainText(
    'Registered, deviceId:',
    {
      timeout: REGISTRATION_TIMEOUT,
    }
  );
  await expect(page.locator(CALLING_SELECTORS.REGISTER_BTN)).toBeDisabled({timeout: AWAIT_TIMEOUT});
  await expect(page.locator(CALLING_SELECTORS.UNREGISTER_BTN)).toBeEnabled({
    timeout: AWAIT_TIMEOUT,
  });
};

export const unregisterLine = async (page: Page): Promise<void> => {
  if (page.isClosed()) return;

  const unregisterBtn = page.locator(CALLING_SELECTORS.UNREGISTER_BTN);
  const canUnregister = await unregisterBtn.isEnabled().catch(() => false);

  if (!canUnregister) return;

  await page.locator(CALLING_SELECTORS.UNREGISTER_BTN).click({timeout: AWAIT_TIMEOUT});
  await expect(page.locator(CALLING_SELECTORS.REGISTRATION_STATUS)).toContainText('Unregistered', {
    timeout: REGISTRATION_TIMEOUT,
  });
};

export const isLineRegistered = (page: Page): Promise<boolean> =>
  page.evaluate(() =>
    (
      Object.values((window as any).callingClient.getLines())[0] as any
    ).registration.isDeviceRegistered()
  );

export const getActiveMobiusUrl = (page: Page): Promise<string> =>
  page.evaluate(() =>
    (
      Object.values((window as any).callingClient.getLines())[0] as any
    ).registration.getActiveMobiusUrl()
  );

/**
 * Mobius URLs the SDK discovered for this account, rather than hardcoded ones:
 * accounts get rehomed between servers, so the catalog is the only reliable source.
 *
 * The WebSocket and HTTP catalogs live on separate CallingClient properties, so the
 * transport the run is pinned to decides which pair is read.
 */
export const getDiscoveredMobiusUrls = (
  page: Page,
  mobiusWss: boolean = isMobiusWsMode()
): Promise<DiscoveredMobiusUrls> =>
  page.evaluate((useWss) => {
    const client = (window as any).callingClient;

    return {
      primary: (useWss ? client?.primaryWssMobiusUris : client?.primaryMobiusUris) ?? [],
      backup: (useWss ? client?.backupWssMobiusUris : client?.backupMobiusUris) ?? [],
    };
  }, mobiusWss);

const normalizeMobiusUrl = (url: string): string => (url.endsWith('/') ? url : `${url}/`);

/**
 * Active Mobius URLs carry a path suffix, so match on prefix rather than equality.
 * Trailing slashes are normalized because the catalog and the active URL disagree on
 * them for the WebSocket transport.
 */
export const isKnownMobiusUrl = (url: string | undefined, urls: string[]): boolean => {
  if (!url) {
    return false;
  }

  const normalized = normalizeMobiusUrl(url);

  return urls.map(normalizeMobiusUrl).some((knownUrl) => normalized.startsWith(knownUrl));
};

export const getDeviceInfo = (page: Page) =>
  page.evaluate(() => {
    const ln = Object.values((window as any).callingClient.getLines())[0] as any;

    return JSON.parse(JSON.stringify(ln.registration.getDeviceInfo()));
  });
