/**
 * Role-based access control for the admin portal. Roles map 1:1 to Cognito groups in the
 * ADMIN user pool. Authorization is enforced by the admin API, never only in the UI.
 */
export const ADMIN_ROLES = [
  'SUPER_ADMIN',
  'OPERATIONS',
  'SHOPPING_AGENT',
  'FINANCE',
  'CONTENT_MANAGER',
  'SUPPORT',
] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const PERMISSIONS = [
  'dashboard:read',
  'customers:read',
  'customers:write',
  'lockers:read',
  'lockers:write',
  'shopping:read',
  'shopping:write',
  /** Register a shopping request for a customer who contacted us another way. */
  'shopping:create_on_behalf',
  'quotations:write',
  'shipments:read',
  'shipments:write',
  /** Register a shipping request for a customer who contacted us another way. */
  'shipments:create_on_behalf',
  /** Register an expected package (e.g. one we are picking up) for a customer. */
  'packages:create_on_behalf',
  'payments:read',
  'payments:write',
  'refunds:write',
  'catalog:write',
  'content:write',
  'support:read',
  'support:write',
  'config:read',
  'config:write',
  'audit:read',
  /** "Can I ship this?" rules and search log. */
  'shipcheck:manage',
  /** Offers and discount codes: view them and their use. */
  'offers:read',
  /** Create, change and pause offers and discount codes. */
  'offers:manage',
  /** RootsLocker Credit: balances, ledgers, referrals and reports. */
  'rewards:read',
  /** Add or remove a customer's credit by hand, up to the configured limit; review referrals. */
  'rewards:adjust',
  /** Adjustments above the limit (finance). */
  'rewards:adjust_large',
  /** Record an expense (and see or remove your own). */
  'expenses:write',
  /** See every staff member's expenses and remove any entry. */
  'expenses:read',
  /** Record a company overhead (packing materials, rent, ...) and see or void your own. */
  'overheads:write',
  /** See every overhead and void any entry. */
  'overheads:read',
  /** Submit your own expense claims (travel, fuel, ...) and follow them. */
  'claims:submit',
  /** See everyone's claims, approve or reject them, and mark them paid. */
  'claims:review',
  /** Payroll register: record and view salaries and allowances. Super Admin and Finance only. */
  'payroll:manage',
  /** Profit and loss, and other finance reports. Super Admin and Finance only. */
  'reports:finance',
  /** Invite staff, change roles, disable accounts. SUPER_ADMIN only. */
  'staff:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  SUPER_ADMIN: ALL,
  OPERATIONS: [
    'claims:submit',
    'dashboard:read',
    'customers:read',
    'lockers:read',
    'lockers:write',
    'shipments:read',
    'shipments:write',
    'shipments:create_on_behalf',
    'packages:create_on_behalf',
    'quotations:write',
    'shopping:read',
    'support:read',
    'config:read',
    'shipcheck:manage',
    'expenses:write',
    'overheads:write',
  ],
  SHOPPING_AGENT: [
    'claims:submit',
    'dashboard:read',
    'customers:read',
    'lockers:read',
    'shopping:read',
    'shopping:write',
    'shopping:create_on_behalf',
    'quotations:write',
    'support:read',
    'config:read',
    'expenses:write',
  ],
  FINANCE: [
    'claims:submit',
    'dashboard:read',
    'customers:read',
    'payments:read',
    'payments:write',
    'refunds:write',
    'shipments:read',
    'shopping:read',
    'config:read',
    'audit:read',
    'expenses:write',
    'claims:review',
    'payroll:manage',
    'reports:finance',
    'expenses:read',
    'overheads:write',
    'overheads:read',
    'offers:read',
    'rewards:read',
    'rewards:adjust',
    'rewards:adjust_large',
  ],
  CONTENT_MANAGER: ['claims:submit', 'dashboard:read', 'catalog:write', 'content:write', 'config:read', 'shipcheck:manage', 'offers:read', 'offers:manage', 'rewards:read'],
  SUPPORT: [
    'claims:submit',
    'dashboard:read',
    'customers:read',
    'lockers:read',
    'shopping:read',
    'shopping:create_on_behalf',
    'packages:create_on_behalf',
    'shipments:read',
    'payments:read',
    'support:read',
    'support:write',
    'expenses:write',
    'offers:read',
    'rewards:read',
    'rewards:adjust',
  ],
};

export function isAdminRole(value: string): value is AdminRole {
  return (ADMIN_ROLES as readonly string[]).includes(value);
}

export function permissionsForRoles(roles: readonly string[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const role of roles) {
    if (!isAdminRole(role)) continue;
    ROLE_PERMISSIONS[role].forEach((p) => out.add(p));
  }
  return out;
}

export function hasPermission(roles: readonly string[], permission: Permission): boolean {
  return permissionsForRoles(roles).has(permission);
}
