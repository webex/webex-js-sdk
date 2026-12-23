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

/**
 * The discovered URLs are only readable once the SDK has initialized, but the route
 * interceptors that classify a registration request as primary or backup have to be
 * installed before that — the WebSocket interceptor in particular has to be in place
 * before the socket is opened.
 *
 * The catalog bridges that gap. Interceptors await a classification instead of reading
 * a set that may still be empty, so a request arriving before discovery waits for the
 * URLs rather than being silently treated as backup. Awaiting cannot deadlock:
 * `discover` only reads client state through `page.evaluate`, so it never waits on an
 * intercepted request.
 */
export class MobiusUrlCatalog {
  private resolveUrls!: (urls: DiscoveredMobiusUrls) => void;

  private readonly urls = new Promise<DiscoveredMobiusUrls>((resolve) => {
    this.resolveUrls = resolve;
  });

  /**
   * Reads the URLs off the live CallingClient. Call once after SDK init and before
   * anything triggers a registration request.
   */
  async discover(page: Page, mobiusWss: boolean = isMobiusWsMode()): Promise<void> {
    const urls = await getDiscoveredMobiusUrls(page, mobiusWss);

    expect(urls.primary, 'SDK discovered no primary Mobius URLs').not.toHaveLength(0);
    expect(urls.backup, 'SDK discovered no backup Mobius URLs').not.toHaveLength(0);

    this.resolveUrls(urls);
  }

  async matchesPrimary(url: string | undefined): Promise<boolean> {
    return isKnownMobiusUrl(url, (await this.urls).primary);
  }

  async matchesBackup(url: string | undefined): Promise<boolean> {
    return isKnownMobiusUrl(url, (await this.urls).backup);
  }
}

export const getDeviceInfo = (page: Page) =>
  page.evaluate(() => {
    const ln = Object.values((window as any).callingClient.getLines())[0] as any;

    return JSON.parse(JSON.stringify(ln.registration.getDeviceInfo()));
  });
