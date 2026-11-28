import {
  GetRoleCredentialsCommand,
  LogoutCommand,
  SSOClient,
  paginateListAccountRoles,
  paginateListAccounts,
} from '@aws-sdk/client-sso';
import {
  AuthorizationPendingException,
  CreateTokenCommand,
  RegisterClientCommand,
  SSOOIDCClient,
  SlowDownException,
  StartDeviceAuthorizationCommand,
} from '@aws-sdk/client-sso-oidc';

const CLIENT_NAME = 'identity-center-creds-manager';
const SCOPES = ['sso:account:access'];
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const REFRESH_GRANT = 'refresh_token';

export interface ClientRegistration {
  clientId: string;
  clientSecret: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

export interface DeviceAuthorization {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  intervalSeconds: number;
}

export interface SsoToken {
  accessToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  refreshToken?: string;
}

export interface AccountInfo {
  accountId: string;
  accountName: string;
  emailAddress: string;
}

export interface RoleCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration: Date;
}

export class LoginCancelledError extends Error {
  constructor() {
    super('Sign-in was cancelled.');
    this.name = 'LoginCancelledError';
  }
}

function required<T>(value: T | undefined | null, field: string): T {
  if (value === undefined || value === null || value === '') {
    throw new Error(`Identity Center returned a response without ${field}.`);
  }
  return value;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new LoginCancelledError());
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new LoginCancelledError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Thin wrapper over the AWS IAM Identity Center OIDC and portal APIs. None of these calls are
 * signed with AWS credentials: the OIDC calls are anonymous and the portal calls use the bearer
 * access token obtained through the device authorization grant.
 */
export class IdentityCenterClient {
  private readonly oidc: SSOOIDCClient;
  private readonly sso: SSOClient;

  constructor(readonly region: string) {
    const common = { region, maxAttempts: 5 };
    this.oidc = new SSOOIDCClient(common);
    this.sso = new SSOClient(common);
  }

  async registerClient(): Promise<ClientRegistration> {
    const response = await this.oidc.send(
      new RegisterClientCommand({
        clientName: CLIENT_NAME,
        clientType: 'public',
        scopes: SCOPES,
        grantTypes: [DEVICE_GRANT, REFRESH_GRANT],
      }),
    );
    return {
      clientId: required(response.clientId, 'clientId'),
      clientSecret: required(response.clientSecret, 'clientSecret'),
      expiresAt: required(response.clientSecretExpiresAt, 'clientSecretExpiresAt') * 1000,
    };
  }

  async startDeviceAuthorization(
    registration: ClientRegistration,
    startUrl: string,
  ): Promise<DeviceAuthorization> {
    const response = await this.oidc.send(
      new StartDeviceAuthorizationCommand({
        clientId: registration.clientId,
        clientSecret: registration.clientSecret,
        startUrl,
      }),
    );
    return {
      deviceCode: required(response.deviceCode, 'deviceCode'),
      userCode: required(response.userCode, 'userCode'),
      verificationUri: required(response.verificationUri, 'verificationUri'),
      verificationUriComplete: required(
        response.verificationUriComplete,
        'verificationUriComplete',
      ),
      expiresAt: Date.now() + required(response.expiresIn, 'expiresIn') * 1000,
      intervalSeconds: response.interval ?? 5,
    };
  }

  /** Polls until the user approves the request in the browser, the code expires or `signal` aborts. */
  async waitForDeviceToken(
    registration: ClientRegistration,
    authorization: DeviceAuthorization,
    signal: AbortSignal,
  ): Promise<SsoToken> {
    let intervalMs = authorization.intervalSeconds * 1000;
    while (Date.now() < authorization.expiresAt) {
      await delay(intervalMs, signal);
      try {
        return await this.createToken({
          clientId: registration.clientId,
          clientSecret: registration.clientSecret,
          grantType: DEVICE_GRANT,
          deviceCode: authorization.deviceCode,
        });
      } catch (error) {
        if (error instanceof AuthorizationPendingException) continue;
        if (error instanceof SlowDownException) {
          intervalMs += 5000;
          continue;
        }
        throw error;
      }
    }
    throw new Error('The sign-in code expired before it was approved. Please try again.');
  }

  refreshToken(registration: ClientRegistration, refreshToken: string): Promise<SsoToken> {
    return this.createToken({
      clientId: registration.clientId,
      clientSecret: registration.clientSecret,
      grantType: REFRESH_GRANT,
      refreshToken,
    });
  }

  async listAccounts(accessToken: string): Promise<AccountInfo[]> {
    const accounts: AccountInfo[] = [];
    for await (const page of paginateListAccounts({ client: this.sso }, { accessToken })) {
      for (const account of page.accountList ?? []) {
        if (!account.accountId) continue;
        accounts.push({
          accountId: account.accountId,
          accountName: account.accountName ?? account.accountId,
          emailAddress: account.emailAddress ?? '',
        });
      }
    }
    return accounts;
  }

  async listAccountRoles(accessToken: string, accountId: string): Promise<string[]> {
    const roles: string[] = [];
    for await (const page of paginateListAccountRoles(
      { client: this.sso },
      { accessToken, accountId },
    )) {
      for (const role of page.roleList ?? []) {
        if (role.roleName) roles.push(role.roleName);
      }
    }
    return roles;
  }

  async getRoleCredentials(
    accessToken: string,
    accountId: string,
    roleName: string,
  ): Promise<RoleCredentials> {
    const response = await this.sso.send(
      new GetRoleCredentialsCommand({ accessToken, accountId, roleName }),
    );
    const credentials = required(response.roleCredentials, 'roleCredentials');
    return {
      accessKeyId: required(credentials.accessKeyId, 'accessKeyId'),
      secretAccessKey: required(credentials.secretAccessKey, 'secretAccessKey'),
      sessionToken: required(credentials.sessionToken, 'sessionToken'),
      expiration: new Date(required(credentials.expiration, 'expiration')),
    };
  }

  /**
   * Invalidates the Identity Center sign-in session server-side. Note that role credentials that
   * were already issued stay valid until their own expiration time.
   */
  async logout(accessToken: string): Promise<void> {
    await this.sso.send(new LogoutCommand({ accessToken }));
  }

  destroy(): void {
    this.oidc.destroy();
    this.sso.destroy();
  }

  private async createToken(input: {
    clientId: string;
    clientSecret: string;
    grantType: string;
    deviceCode?: string;
    refreshToken?: string;
  }): Promise<SsoToken> {
    const response = await this.oidc.send(new CreateTokenCommand(input));
    const token: SsoToken = {
      accessToken: required(response.accessToken, 'accessToken'),
      expiresAt: Date.now() + required(response.expiresIn, 'expiresIn') * 1000,
    };
    const refreshToken = response.refreshToken ?? input.refreshToken;
    if (refreshToken) token.refreshToken = refreshToken;
    return token;
  }
}
