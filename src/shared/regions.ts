/** AWS regions where IAM Identity Center can be enabled. Used for suggestions and hints only. */
export const AWS_REGIONS = [
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
  'af-south-1',
  'ap-east-1',
  'ap-south-1',
  'ap-south-2',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-southeast-3',
  'ap-southeast-4',
  'ap-southeast-5',
  'ap-southeast-7',
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'ca-central-1',
  'ca-west-1',
  'eu-central-1',
  'eu-central-2',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'eu-south-1',
  'eu-south-2',
  'eu-north-1',
  'il-central-1',
  'me-south-1',
  'me-central-1',
  'mx-central-1',
  'sa-east-1',
  'us-gov-east-1',
  'us-gov-west-1',
  'cn-north-1',
  'cn-northwest-1',
];

export function isKnownRegion(region: string): boolean {
  return AWS_REGIONS.includes(region);
}

const REGION_IN_PORTAL_URL = /\.portal\.([a-z0-9-]+)\.app\.aws$/;

/** Reads the region from new-style portal URLs such as https://ssoins-x.portal.eu-west-1.app.aws */
export function regionFromPortalUrl(startUrl: string): string | undefined {
  try {
    return REGION_IN_PORTAL_URL.exec(new URL(startUrl).hostname)?.[1];
  } catch {
    return undefined;
  }
}

/** Host suffixes of AWS access portal URLs (commercial, GovCloud and China partitions). */
export const PORTAL_HOST_SUFFIXES = ['.awsapps.com', '.app.aws', '.awsapps.cn'];

export function isPortalHost(hostname: string): boolean {
  return PORTAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}
