import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminSetUserPasswordCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
  UsernameExistsException,
  UserNotFoundException,
  type AttributeType,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { randomBytes } from 'node:crypto';
import { ADMIN_ROLES, isAdminRole, type AdminRole } from '@rootslocker/shared';
import { conflict, notFound } from '../lib/errors';

/** INVITED: temporary password not yet changed. RESET_REQUIRED: must reset before signing in. */
export type StaffStatus = 'INVITED' | 'ACTIVE' | 'RESET_REQUIRED';

export interface StaffMember {
  /** Stable identifier (the Cognito `sub`) — the same id that appears in audit logs. */
  id: string;
  email: string;
  name: string;
  roles: AdminRole[];
  status: StaffStatus;
  enabled: boolean;
  createdAt: string;
}

/**
 * Staff accounts live in the ADMIN user pool and roles are its groups. This interface keeps
 * the service layer independent of Cognito so it can be tested without AWS.
 */
export interface StaffDirectory {
  list(): Promise<StaffMember[]>;
  get(id: string): Promise<StaffMember>;
  /** Creates the account and emails a temporary password. */
  invite(input: { email: string; name: string }): Promise<StaffMember>;
  /**
   * Emails a new temporary password (re-sending the invitation). The person must choose a new
   * password at their next sign-in; their authenticator app stays enrolled.
   */
  sendTemporaryPassword(id: string): Promise<void>;
  addRole(id: string, role: AdminRole): Promise<void>;
  removeRole(id: string, role: AdminRole): Promise<void>;
  /** Disabling also signs the person out everywhere (refresh tokens are revoked). */
  setEnabled(id: string, enabled: boolean): Promise<void>;
}

const attr = (attrs: AttributeType[] | undefined, name: string) => attrs?.find((a) => a.Name === name)?.Value ?? '';

function toStatus(cognitoStatus: string | undefined): StaffStatus {
  if (cognitoStatus === 'FORCE_CHANGE_PASSWORD') return 'INVITED';
  if (cognitoStatus === 'RESET_REQUIRED') return 'RESET_REQUIRED';
  return 'ACTIVE';
}

export class CognitoStaffDirectory implements StaffDirectory {
  constructor(
    private readonly poolId: string,
    private readonly client = new CognitoIdentityProviderClient({}),
  ) {}

  private member(u: { Username?: string; Attributes?: AttributeType[]; UserAttributes?: AttributeType[]; UserStatus?: string; Enabled?: boolean; UserCreateDate?: Date }, roles: AdminRole[]): StaffMember {
    const attrs = u.Attributes ?? u.UserAttributes;
    return {
      id: attr(attrs, 'sub') || u.Username!,
      email: attr(attrs, 'email'),
      name: attr(attrs, 'name'),
      roles,
      status: toStatus(u.UserStatus),
      enabled: u.Enabled ?? true,
      createdAt: (u.UserCreateDate ?? new Date(0)).toISOString(),
    };
  }

  private async rethrow<T>(p: Promise<T>): Promise<T> {
    try {
      return await p;
    } catch (err) {
      if (err instanceof UserNotFoundException) throw notFound('Staff member');
      if (err instanceof UsernameExistsException) throw conflict('A staff account with this email already exists');
      throw err;
    }
  }

  async list(): Promise<StaffMember[]> {
    const users: UserType[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(new ListUsersCommand({ UserPoolId: this.poolId, Limit: 60, PaginationToken: token }));
      users.push(...(page.Users ?? []));
      token = page.PaginationToken;
    } while (token);

    // One call per role is far cheaper than one call per user.
    const rolesByUser = new Map<string, AdminRole[]>();
    for (const role of ADMIN_ROLES) {
      let next: string | undefined;
      do {
        const page = await this.client.send(new ListUsersInGroupCommand({ UserPoolId: this.poolId, GroupName: role, Limit: 60, NextToken: next }));
        for (const u of page.Users ?? []) rolesByUser.set(u.Username!, [...(rolesByUser.get(u.Username!) ?? []), role]);
        next = page.NextToken;
      } while (next);
    }
    return users.map((u) => this.member(u, rolesByUser.get(u.Username!) ?? []));
  }

  async get(id: string): Promise<StaffMember> {
    const [u, groups] = await this.rethrow(
      Promise.all([
        this.client.send(new AdminGetUserCommand({ UserPoolId: this.poolId, Username: id })),
        this.client.send(new AdminListGroupsForUserCommand({ UserPoolId: this.poolId, Username: id })),
      ]),
    );
    return this.member(u, (groups.Groups ?? []).map((g) => g.GroupName ?? '').filter(isAdminRole));
  }

  async invite(input: { email: string; name: string }): Promise<StaffMember> {
    const res = await this.rethrow(
      this.client.send(
        new AdminCreateUserCommand({
          UserPoolId: this.poolId,
          Username: input.email,
          DesiredDeliveryMediums: ['EMAIL'],
          UserAttributes: [
            { Name: 'email', Value: input.email },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'name', Value: input.name },
          ],
        }),
      ),
    );
    return this.member(res.User!, []);
  }

  async sendTemporaryPassword(id: string): Promise<void> {
    const member = await this.get(id);
    // Cognito only re-sends invitations to accounts awaiting a password change, so an active
    // account is first given a random temporary password (never shown to anyone) and signed out.
    if (member.status !== 'INVITED') {
      const temporary = `Rl1!${randomBytes(18).toString('base64url')}`;
      await this.rethrow(this.client.send(new AdminSetUserPasswordCommand({ UserPoolId: this.poolId, Username: id, Password: temporary, Permanent: false })));
      await this.rethrow(this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: this.poolId, Username: id })));
    }
    await this.rethrow(this.client.send(new AdminCreateUserCommand({ UserPoolId: this.poolId, Username: member.email, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'] })));
  }

  async addRole(id: string, role: AdminRole): Promise<void> {
    await this.rethrow(this.client.send(new AdminAddUserToGroupCommand({ UserPoolId: this.poolId, Username: id, GroupName: role })));
  }

  async removeRole(id: string, role: AdminRole): Promise<void> {
    await this.rethrow(this.client.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: this.poolId, Username: id, GroupName: role })));
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (enabled) {
      await this.rethrow(this.client.send(new AdminEnableUserCommand({ UserPoolId: this.poolId, Username: id })));
      return;
    }
    await this.rethrow(this.client.send(new AdminDisableUserCommand({ UserPoolId: this.poolId, Username: id })));
    await this.rethrow(this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: this.poolId, Username: id })));
  }
}

/** In-memory directory for local development and tests. */
export class MemoryStaffDirectory implements StaffDirectory {
  private readonly members = new Map<string, StaffMember>();
  readonly invitesSent: string[] = [];
  private seq = 0;

  constructor(seed: Array<Omit<StaffMember, 'status' | 'enabled' | 'createdAt'> & Partial<StaffMember>> = []) {
    for (const m of seed) this.members.set(m.id, { status: 'ACTIVE', enabled: true, createdAt: '2026-01-01T00:00:00.000Z', ...m, roles: [...m.roles] });
  }

  private find(id: string): StaffMember {
    const m = this.members.get(id);
    if (!m) throw notFound('Staff member');
    return m;
  }

  async list() {
    return [...this.members.values()].map((m) => ({ ...m, roles: [...m.roles] }));
  }

  async get(id: string) {
    const m = this.find(id);
    return { ...m, roles: [...m.roles] };
  }

  async invite(input: { email: string; name: string }) {
    const email = input.email.toLowerCase();
    if ([...this.members.values()].some((m) => m.email === email)) throw conflict('A staff account with this email already exists');
    const m: StaffMember = { id: `local-staff-${++this.seq}`, email, name: input.name, roles: [], status: 'INVITED', enabled: true, createdAt: new Date().toISOString() };
    this.members.set(m.id, m);
    this.invitesSent.push(email);
    return { ...m };
  }

  async sendTemporaryPassword(id: string) {
    const m = this.find(id);
    m.status = 'INVITED';
    this.invitesSent.push(m.email);
  }

  async addRole(id: string, role: AdminRole) {
    const m = this.find(id);
    if (!m.roles.includes(role)) m.roles.push(role);
  }

  async removeRole(id: string, role: AdminRole) {
    const m = this.find(id);
    m.roles = m.roles.filter((r) => r !== role);
  }

  async setEnabled(id: string, enabled: boolean) {
    this.find(id).enabled = enabled;
  }
}

/** Fails clearly when a function without access to the admin pool tries to manage staff. */
export class UnconfiguredStaffDirectory implements StaffDirectory {
  private fail(): never {
    throw new Error('Staff directory is not configured (ADMIN_USER_POOL_ID is not set)');
  }
  list = async () => this.fail();
  get = async () => this.fail();
  invite = async () => this.fail();
  sendTemporaryPassword = async () => this.fail();
  addRole = async () => this.fail();
  removeRole = async () => this.fail();
  setEnabled = async () => this.fail();
}
