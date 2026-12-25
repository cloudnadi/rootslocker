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
  /** Read-only access to the books for an external accountant or auditor. Cannot create, change, approve or pay anything. */
  'AUDITOR',
  /** Add-on for an auditor (or anyone) who may also see the payroll register, read-only. Combine with AUDITOR for a payroll audit. */
  'PAYROLL_VIEWER',
] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const PERMISSIONS = [
  'dashboard:read',
  'customers:read',
  'customers:write',
  /** Correct a customer's details (name, phone, country, currency) with a reason, including a name locked by an ID check. */
  'customers:edit_profile',
  /** Register a customer account for someone who contacted us another way; they get a temporary password by email. */
  'customers:register',
  /** Deactivate a customer account (sign-in disabled, nothing deleted) and reactivate it. */
  'customers:deactivate',
  /** Download every customer's name, email and phone as one file. Super Admin only; every download is audited. */
  'customers:export',
  'lockers:read',
  'lockers:write',
  'shopping:read',
  'shopping:write',
  /** Register a shopping request for a customer who contacted us another way. */
  'shopping:create_on_behalf',
  'quotations:write',
  /** Approve a sent quotation for a customer who agreed or paid outside the website. Recording the money needs payments:write too. */
  'quotations:approve_on_behalf',
  /** Staff shipping cost calculator: price a parcel with every applicable service and download a PDF quote. Saves nothing. */
  'calculator:use',
  'shipments:read',
  'shipments:write',
  /** Register a shipping request for a customer who contacted us another way. */
  'shipments:create_on_behalf',
  /** Register an expected package (e.g. one we are picking up) for a customer. */
  'packages:create_on_behalf',
  'payments:read',
  'payments:write',
  'refunds:write',
  /** Raise a GST invoice on demand for a walk-in customer (pickup and delivery, shipping within India); see and download those. */
  'invoices:create_walk_in',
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
  /** See every staff member's order costs and the costing, margin and customer-margin views. Read-only. */
  'expenses:view',
  /** Remove any order-cost entry. */
  'expenses:manage',
  /** Record a company overhead (packing materials, rent, ...) and see or void your own. */
  'overheads:write',
  /** See every overhead and its bills. Read-only. */
  'overheads:view',
  /** Void any overhead and attach bills to anyone's entry. */
  'overheads:manage',
  /** Submit your own expense claims (travel, fuel, ...) and follow them. */
  'claims:submit',
  /** See everyone's claims. Read-only. */
  'claims:view',
  /** Approve or reject claims and mark them paid. */
  'claims:review',
  /** See the payroll register. Read-only. Super Admin, Finance and the PAYROLL_VIEWER add-on. */
  'payroll:view',
  /** Record and void payroll entries. Super Admin and Finance only. */
  'payroll:manage',
  /** Profit and loss, and other finance reports (payroll lines only with payroll:view). Read-only. */
  'reports:finance',
  /** Close a month's books (locks the finance records dated in it) and see the month-end checks. */
  'books:close',
  /** Reopen a closed month for corrections. Super Admin only. */
  'books:reopen',
  /** Delete a shipment request or locker item created by mistake (before any payment), or a cancelled quotation. Super Admin only. */
  'records:delete',
  /** Review customers' government-ID uploads (view the documents, approve or reject). Every view is audited. */
  'identity:review',
  /** Invite staff, change roles, disable accounts. SUPER_ADMIN only. */
  'staff:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  SUPER_ADMIN: ALL,
  OPERATIONS: [
    'claims:submit',
    'calculator:use',
    'dashboard:read',
    'customers:read',
    'lockers:read',
    'lockers:write',
    'shipments:read',
    'shipments:write',
    'shipments:create_on_behalf',
    'packages:create_on_behalf',
    'quotations:write',
    'quotations:approve_on_behalf',
    'shopping:read',
    'support:read',
    'config:read',
    'shipcheck:manage',
    'expenses:write',
    'overheads:write',
    'identity:review',
    'customers:edit_profile',
    'customers:register',
    'customers:deactivate',
    'invoices:create_walk_in',
  ],
  SHOPPING_AGENT: [
    'claims:submit',
    'calculator:use',
    'dashboard:read',
    'customers:read',
    'lockers:read',
    'shopping:read',
    'shopping:write',
    'shopping:create_on_behalf',
    'quotations:write',
    'quotations:approve_on_behalf',
    'support:read',
    'config:read',
    'expenses:write',
  ],
  FINANCE: [
    'claims:submit',
    'calculator:use',
    'dashboard:read',
    'customers:read',
    'payments:read',
    'payments:write',
    'refunds:write',
    'invoices:create_walk_in',
    'shipments:read',
    'shopping:read',
    'config:read',
    'audit:read',
    'expenses:write',
    'claims:view',
    'claims:review',
    'books:close',
    'payroll:view',
    'payroll:manage',
    'reports:finance',
    'expenses:view',
    'expenses:manage',
    'overheads:write',
    'overheads:view',
    'overheads:manage',
    'offers:read',
    'rewards:read',
    'rewards:adjust',
    'rewards:adjust_large',
  ],
  CONTENT_MANAGER: ['claims:submit', 'dashboard:read', 'catalog:write', 'content:write', 'config:read', 'shipcheck:manage', 'offers:read', 'offers:manage', 'rewards:read'],
  SUPPORT: [
    'claims:submit',
    'calculator:use',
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
    'identity:review',
    'customers:edit_profile',
    'customers:register',
    'customers:deactivate',
  ],
  AUDITOR: [
    'dashboard:read',
    'expenses:view',
    'overheads:view',
    'claims:view',
    'reports:finance',
    'payments:read',
    'audit:read',
    'config:read',
  ],
  PAYROLL_VIEWER: ['payroll:view'],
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
