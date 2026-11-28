import type { AvailableUpdate } from '../../shared/types';

/** GitHub repository the official releases are published from. */
export const RELEASES_REPOSITORY = 'remagdoku/identity-center-creds-manager';
export const RELEASES_PAGE_URL = `https://github.com/${RELEASES_REPOSITORY}/releases`;
const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${RELEASES_REPOSITORY}/releases/latest`;

/** How often to ask GitHub. Unauthenticated API calls are limited to 60 an hour per IP. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60_000;
/** After a failed check (offline, proxy, rate limit), try again sooner than the full interval. */
export const UPDATE_RETRY_INTERVAL_MS = 60 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,64}))?$/;

interface ParsedVersion {
  core: [number, number, number];
  prerelease?: string;
}

function parseVersion(version: string): ParsedVersion | undefined {
  const match = VERSION.exec(version.trim());
  if (!match) return undefined;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    ...(match[4] && { prerelease: match[4] }),
  };
}

/**
 * True when `candidate` is a newer stable version than `current`. Pre-release candidates are never
 * offered; a pre-release current version is older than the same stable version.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const next = parseVersion(candidate);
  const installed = parseVersion(current);
  if (!next || !installed || next.prerelease) return false;
  for (let i = 0; i < 3; i++) {
    const a = next.core[i] as number;
    const b = installed.core[i] as number;
    if (a !== b) return a > b;
  }
  return installed.prerelease !== undefined;
}

/**
 * Reads the GitHub "latest release" response. Only the tag is used: the page URL is built here
 * rather than taken from the response, so the app can only ever open this repository's releases.
 */
export function parseLatestRelease(body: unknown): AvailableUpdate | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { tag_name: tag, draft, prerelease } = body as Record<string, unknown>;
  if (typeof tag !== 'string' || draft === true || prerelease === true) return undefined;
  const parsed = parseVersion(tag);
  if (!parsed || parsed.prerelease) return undefined;
  return {
    version: parsed.core.join('.'),
    url: `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(tag.trim())}`,
  };
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Asks GitHub for the latest published release. Resolves to undefined when there is none. */
export async function fetchLatestRelease(fetch: FetchLike): Promise<AvailableUpdate | undefined> {
  const response = await fetch(LATEST_RELEASE_API_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'identity-center-creds-manager',
    },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
  return parseLatestRelease(await response.json());
}

/** Keeps track of whether a newer release exists, asking GitHub at most once per interval. */
export class UpdateChecker {
  private available?: AvailableUpdate;
  private nextCheckAt = 0;
  private inFlight?: Promise<void>;
  /** Incremented by reset() so that a check still in flight cannot bring an update back. */
  private generation = 0;

  constructor(
    private readonly currentVersion: string,
    private readonly fetchLatest: () => Promise<AvailableUpdate | undefined>,
    private readonly now: () => number,
  ) {}

  get availableUpdate(): AvailableUpdate | undefined {
    return this.available;
  }

  /**
   * Checks if the interval has passed (or `force` is set). Resolves to true when the available
   * update changed. Never rejects: a failed check only schedules a retry.
   */
  async check(force = false): Promise<boolean> {
    if (this.inFlight) {
      await this.inFlight;
      return false;
    }
    if (!force && this.now() < this.nextCheckAt) return false;
    const before = this.available?.version;
    const generation = this.generation;
    this.inFlight = this.fetchLatest()
      .then((latest) => {
        if (generation !== this.generation) return;
        this.available =
          latest && isNewerVersion(latest.version, this.currentVersion) ? latest : undefined;
        this.nextCheckAt = this.now() + UPDATE_CHECK_INTERVAL_MS;
      })
      .catch((error: unknown) => {
        if (generation !== this.generation) return;
        console.warn('Update check failed:', error instanceof Error ? error.message : error);
        this.nextCheckAt = this.now() + UPDATE_RETRY_INTERVAL_MS;
      })
      .finally(() => (this.inFlight = undefined));
    await this.inFlight;
    return this.available?.version !== before;
  }

  /** Forgets any known update, e.g. when the user turns update checks off. */
  reset(): boolean {
    const had = this.available !== undefined;
    this.generation++;
    this.available = undefined;
    this.nextCheckAt = 0;
    return had;
  }
}
