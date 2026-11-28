/**
 * Input validation for everything that crosses the IPC boundary. The renderer is treated as
 * untrusted: every value is checked here before it reaches AWS APIs or the filesystem.
 */
import { isPortalHost, regionFromPortalUrl } from '../../shared/regions';
import type { IdentityCenterInput, ProfileRef, Settings } from '../../shared/types';
import { isValidProfileName } from './credentials-file';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;
const ACCOUNT_ID = /^\d{12}$/;
const ROLE_NAME = /^[\w+=,.@-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TEMPLATE_TOKENS = /\{(account|accountId|role|ic)\}/g;
const MAX_LABEL_LENGTH = 64;

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string.`);
  return value.trim();
}

function asObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

export function validateId(value: unknown): string {
  const id = asString(value, 'id');
  if (!UUID.test(id)) throw new ValidationError('Invalid identifier.');
  return id;
}

export function validateLabel(value: unknown): string {
  const label = asString(value, 'Name');
  if (label.length === 0 || label.length > MAX_LABEL_LENGTH) {
    throw new ValidationError(`Name must be between 1 and ${MAX_LABEL_LENGTH} characters.`);
  }
  if (/\p{Cc}/u.test(label)) throw new ValidationError('Name contains control characters.');
  return label;
}

export function validateRegion(value: unknown): string {
  const region = asString(value, 'Region').toLowerCase();
  if (!REGION.test(region)) throw new ValidationError(`"${region}" is not a valid AWS region.`);
  return region;
}

export function validateStartUrl(value: unknown): string {
  const raw = asString(value, 'Start URL');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError('Start URL is not a valid URL.');
  }
  if (url.protocol !== 'https:') throw new ValidationError('Start URL must use https.');
  if (url.username || url.password)
    throw new ValidationError('Start URL must not contain credentials.');
  if (raw.length > 512) throw new ValidationError('Start URL is too long.');
  if (!isPortalHost(url.hostname)) {
    throw new ValidationError(
      `"${url.hostname}" is not an AWS access portal address. The URL looks like ` +
        'https://d-xxxxxxxxxx.awsapps.com/start or https://ssoins-xxxxxxxx.portal.<region>.app.aws ' +
        '(IAM Identity Center console → Settings → AWS access portal URL).',
    );
  }
  // Identity Center identifies the instance by the exact URL string, so keep the user's input.
  return raw;
}

/** Extracts the region from new-style portal URLs such as https://ssoins-x.portal.eu-west-1.app.aws */
export function inferRegionFromStartUrl(startUrl: string): string | undefined {
  const region = regionFromPortalUrl(startUrl);
  return region && REGION.test(region) ? region : undefined;
}

export function validateIdentityCenterInput(value: unknown): IdentityCenterInput {
  const input = asObject(value, 'Identity Center');
  const label = validateLabel(input['label']);
  const startUrl = validateStartUrl(input['startUrl']);
  const region = validateRegion(input['region']);
  const urlRegion = inferRegionFromStartUrl(startUrl);
  if (urlRegion && urlRegion !== region) {
    throw new ValidationError(
      `This access portal URL belongs to ${urlRegion}, but the region is set to ${region}. ` +
        `Set the region to ${urlRegion}.`,
    );
  }
  return { label, startUrl, region };
}

export function validateProfileRef(value: unknown): ProfileRef {
  const input = asObject(value, 'Profile');
  const accountId = asString(input['accountId'], 'Account id');
  const roleName = asString(input['roleName'], 'Role name');
  if (!ACCOUNT_ID.test(accountId)) throw new ValidationError('Invalid account id.');
  if (!ROLE_NAME.test(roleName)) throw new ValidationError('Invalid role name.');
  return { identityCenterId: validateId(input['identityCenterId']), accountId, roleName };
}

export function validateProfileName(value: unknown): string {
  const name = asString(value, 'Profile name');
  if (!isValidProfileName(name)) {
    throw new ValidationError(
      'Profile names must start with a letter or digit and only contain letters, digits and . _ - @ + (max 128).',
    );
  }
  return name;
}

export function validateBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new ValidationError(`${field} must be true or false.`);
  return value;
}

export function validateSettingsPatch(value: unknown): Partial<Settings> {
  const input = asObject(value, 'Settings');
  const patch: Partial<Settings> = {};
  if ('clearOnExit' in input)
    patch.clearOnExit = validateBoolean(input['clearOnExit'], 'clearOnExit');
  if ('checkForUpdates' in input)
    patch.checkForUpdates = validateBoolean(input['checkForUpdates'], 'checkForUpdates');
  if ('profileNameTemplate' in input) {
    const template = asString(input['profileNameTemplate'], 'Profile name template');
    const sample = renderProfileName(template, {
      account: 'acme-prod',
      accountId: '123456789012',
      role: 'ReadOnly',
      ic: 'corp',
    });
    if (!template.match(TEMPLATE_TOKENS) || !isValidProfileName(sample)) {
      throw new ValidationError(
        'The template must contain at least one of {account}, {accountId}, {role}, {ic} and produce a valid profile name.',
      );
    }
    patch.profileNameTemplate = template;
  }
  return patch;
}

/** Turns arbitrary text (e.g. an account name with spaces) into a safe profile name fragment. */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._@+-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[^A-Za-z0-9]+|-+$/g, '');
}

export function renderProfileName(
  template: string,
  values: { account: string; accountId: string; role: string; ic: string },
): string {
  const rendered = template.replace(
    TEMPLATE_TOKENS,
    (_, token: keyof typeof values) => values[token],
  );
  return slugify(rendered).slice(0, 128);
}
