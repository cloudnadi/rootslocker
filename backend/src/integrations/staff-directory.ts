import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminSetUserPasswordCommand,
  AdminUpdateUserAttributesCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
  UsernameExistsException,
  UserNotFoundException,
  type AttributeType,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { randomInt } from 'node:crypto';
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
  /**
   * Creates the account with a temporary password and returns it. Cognito sends nothing: the caller emails the
   * branded invitation (services/staff.ts), so every staff email uses the same layout and environment label.
   */
  invite(input: { email: string; name: string }): Promise<IssuedPassword>;
  /**
   * Gives the account a new temporary password (re-sending an invitation or resetting a forgotten password) and
   * returns it for the caller to email. The person must choose a new password at their next sign-in; an active
   * account is signed out everywhere first. Their authenticator app stays enrolled.
   */
  issueTemporaryPassword(id: string): Promise<IssuedPassword>;
  addRole(id: string, role: AdminRole): Promise<void>;
  removeRole(id: string, role: AdminRole): Promise<void>;
  /** Disabling also signs the person out everywhere (refresh tokens are revoked). */
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** Changes the display name. The email is the sign-in and is not changed here. */
  setName(id: string, name: string): Promise<void>;
}

/** A temporary password and the account it belongs to. Never logged, stored or audited: it is only emailed. */
export interface IssuedPassword {
  member: StaffMember;
  temporaryPassword: string;
}

// No look-alike characters (0/O, 1/l/I), so the password can be typed from a phone screen.
const LETTERS_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LETTERS_LOWER = 'abcdefghijkmnpqrstuvwxyz';
const DIGITS = '23456789';
const ALPHABET = LETTERS_UPPER + LETTERS_LOWER + DIGITS;

/**
 * A random temporary password such as "Hq7d-Km3x-Pa9w-Rt4e": 16 characters from a 56-letter alphabet (about 93 bits)
 * in four groups. The hyphens are the symbol, so it always meets the pool policy (12+ characters, upper, lower,
 * digit, symbol).
 */
export function generateTemporaryPassword(): string {
  for (;;) {
    const groups = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''));
    const p = groups.join('-');
    if (/[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p)) return p;
  }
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

  async invite(input: { email: string; name: string }): Promise<IssuedPassword> {
    const temporaryPassword = generateTemporaryPassword();
    const res = await this.rethrow(
      this.client.send(
        new AdminCreateUserCommand({
          UserPoolId: this.poolId,
          Username: input.email,
          TemporaryPassword: temporaryPassword,
          MessageAction: 'SUPPRESS', // our own branded email carries the password (services/staff.ts)
          UserAttributes: [
            { Name: 'email', Value: input.email },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'name', Value: input.name },
          ],
        }),
      ),
    );
    return { member: this.member(res.User!, []), temporaryPassword };
  }

  async issueTemporaryPassword(id: string): Promise<IssuedPassword> {
    const member = await this.get(id);
    const temporaryPassword = generateTemporaryPassword();
    // Permanent: false puts the account in FORCE_CHANGE_PASSWORD, as a new invitation would.
    await this.rethrow(this.client.send(new AdminSetUserPasswordCommand({ UserPoolId: this.poolId, Username: id, Password: temporaryPassword, Permanent: false })));
    if (member.status !== 'INVITED') await this.rethrow(this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: this.poolId, Username: id })));
    return { member: { ...member, status: 'INVITED' }, temporaryPassword };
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

  async setName(id: string, name: string): Promise<void> {
    await this.rethrow(this.client.send(new AdminUpdateUserAttributesCommand({ UserPoolId: this.poolId, Username: id, UserAttributes: [{ Name: 'name', Value: name }] })));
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

  async invite(input: { email: string; name: string }): Promise<IssuedPassword> {
    const email = input.email.toLowerCase();
    if ([...this.members.values()].some((m) => m.email === email)) throw conflict('A staff account with this email already exists');
    const m: StaffMember = { id: `local-staff-${++this.seq}`, email, name: input.name, roles: [], status: 'INVITED', enabled: true, createdAt: new Date().toISOString() };
    this.members.set(m.id, m);
    this.invitesSent.push(email);
    return { member: { ...m }, temporaryPassword: generateTemporaryPassword() };
  }

  async issueTemporaryPassword(id: string): Promise<IssuedPassword> {
    const m = this.find(id);
    m.status = 'INVITED';
    this.invitesSent.push(m.email);
    return { member: { ...m, roles: [...m.roles] }, temporaryPassword: generateTemporaryPassword() };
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

  async setName(id: string, name: string) {
    this.find(id).name = name;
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
  issueTemporaryPassword = async () => this.fail();
  addRole = async () => this.fail();
  removeRole = async () => this.fail();
  setEnabled = async () => this.fail();
  setName = async () => this.fail();
}
