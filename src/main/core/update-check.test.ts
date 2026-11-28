import { describe, expect, it, vi } from 'vitest';
import {
  RELEASES_PAGE_URL,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_RETRY_INTERVAL_MS,
  UpdateChecker,
  fetchLatestRelease,
  isNewerVersion,
  parseLatestRelease,
} from './update-check';

describe('isNewerVersion', () => {
  it('compares major, minor and patch numerically', () => {
    expect(isNewerVersion('0.2.0', '0.1.1')).toBe(true);
    expect(isNewerVersion('0.10.0', '0.9.9')).toBe(true);
    expect(isNewerVersion('1.0.0', '0.99.99')).toBe(true);
    expect(isNewerVersion('v0.1.2', '0.1.1')).toBe(true);
    expect(isNewerVersion('0.1.1', '0.1.1')).toBe(false);
    expect(isNewerVersion('0.1.0', '0.1.1')).toBe(false);
  });

  it('never offers a pre-release, but a pre-release install is older than its stable version', () => {
    expect(isNewerVersion('0.3.0-beta.1', '0.2.0')).toBe(false);
    expect(isNewerVersion('0.2.0', '0.2.0-beta.1')).toBe(true);
  });

  it('ignores versions it cannot read', () => {
    expect(isNewerVersion('latest', '0.1.0')).toBe(false);
    expect(isNewerVersion('0.2.0', 'dev')).toBe(false);
  });
});

describe('parseLatestRelease', () => {
  it('builds the release page URL from the tag', () => {
    expect(
      parseLatestRelease({
        tag_name: 'v0.2.0',
        html_url: 'https://evil.example/download',
        draft: false,
        prerelease: false,
      }),
    ).toEqual({ version: '0.2.0', url: `${RELEASES_PAGE_URL}/tag/v0.2.0` });
  });

  it('rejects drafts, pre-releases and odd tags', () => {
    expect(parseLatestRelease({ tag_name: 'v0.2.0', draft: true })).toBeUndefined();
    expect(parseLatestRelease({ tag_name: 'v0.2.0', prerelease: true })).toBeUndefined();
    expect(parseLatestRelease({ tag_name: 'v0.2.0-rc.1' })).toBeUndefined();
    expect(parseLatestRelease({ tag_name: '../../evil' })).toBeUndefined();
    expect(parseLatestRelease(null)).toBeUndefined();
  });
});

describe('fetchLatestRelease', () => {
  it('asks the GitHub API without cookies and reads the tag', async () => {
    const fetch = vi.fn(async () => Response.json({ tag_name: 'v1.2.3' }));
    await expect(fetchLatestRelease(fetch)).resolves.toMatchObject({ version: '1.2.3' });
    expect(fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/remagdoku/identity-center-creds-manager/releases/latest',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
  });

  it('treats "no release yet" as no update and other statuses as failures', async () => {
    await expect(
      fetchLatestRelease(async () => new Response('', { status: 404 })),
    ).resolves.toBeUndefined();
    await expect(fetchLatestRelease(async () => new Response('', { status: 403 }))).rejects.toThrow(
      '403',
    );
  });
});

describe('UpdateChecker', () => {
  const release = (version: string) => ({ version, url: `${RELEASES_PAGE_URL}/tag/v${version}` });

  it('reports a newer release and waits for the interval before asking again', async () => {
    let now = 0;
    const fetchLatest = vi.fn(async () => release('0.2.0'));
    const checker = new UpdateChecker('0.1.1', fetchLatest, () => now);

    await expect(checker.check()).resolves.toBe(true);
    expect(checker.availableUpdate?.version).toBe('0.2.0');

    now += UPDATE_CHECK_INTERVAL_MS - 1;
    await expect(checker.check()).resolves.toBe(false);
    expect(fetchLatest).toHaveBeenCalledTimes(1);

    now += 1;
    await checker.check();
    expect(fetchLatest).toHaveBeenCalledTimes(2);
  });

  it('ignores releases that are not newer', async () => {
    const checker = new UpdateChecker(
      '0.2.0',
      async () => release('0.2.0'),
      () => 0,
    );
    await expect(checker.check()).resolves.toBe(false);
    expect(checker.availableUpdate).toBeUndefined();
  });

  it('retries sooner after a failure and keeps what it knew', async () => {
    let now = 0;
    const fetchLatest = vi
      .fn<() => Promise<ReturnType<typeof release>>>()
      .mockResolvedValueOnce(release('0.2.0'))
      .mockRejectedValue(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const checker = new UpdateChecker('0.1.1', fetchLatest, () => now);

    await checker.check();
    now += UPDATE_CHECK_INTERVAL_MS;
    await expect(checker.check()).resolves.toBe(false);
    expect(checker.availableUpdate?.version).toBe('0.2.0');

    now += UPDATE_RETRY_INTERVAL_MS;
    await checker.check();
    expect(fetchLatest).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it('does not let a check still in flight bring an update back after reset', async () => {
    let resolve: (value: ReturnType<typeof release>) => void = () => undefined;
    const checker = new UpdateChecker(
      '0.1.1',
      () => new Promise((r) => (resolve = r)),
      () => 0,
    );
    const pending = checker.check();
    checker.reset();
    resolve(release('0.2.0'));
    await pending;
    expect(checker.availableUpdate).toBeUndefined();
  });
});
