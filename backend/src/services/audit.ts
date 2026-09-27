import type { AuditLogEntry } from '@rootslocker/shared';
import { newId } from '../lib/ids';
import type { Actor, Deps } from './context';

/** Picks only the fields that changed so audit entries stay small and readable. */
export function diff(prev: Record<string, unknown> | undefined, next: Record<string, unknown> | undefined) {
  if (!prev || !next) return { previousValue: prev, newValue: next };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const ignore = new Set(['version', 'updatedAt']);
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (ignore.has(k)) continue;
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) {
      before[k] = prev[k];
      after[k] = next[k];
    }
  }
  return { previousValue: before, newValue: after };
}

export function buildAudit(
  deps: Deps,
  actor: Actor,
  action: string,
  entity: { type: string; id: string; userId?: string },
  prev?: unknown,
  next?: unknown,
): AuditLogEntry {
  const d = diff(prev as Record<string, unknown>, next as Record<string, unknown>);
  return {
    id: newId(),
    actorId: actor.id,
    actorType: actor.type,
    actorEmail: actor.email,
    action,
    entityType: entity.type,
    entityId: entity.id,
    subjectUserId: entity.userId,
    previousValue: d.previousValue,
    newValue: d.newValue,
    ipAddress: actor.ip,
    timestamp: deps.clock.now().toISOString(),
  };
}

export async function audit(
  deps: Deps,
  actor: Actor,
  action: string,
  entity: { type: string; id: string; userId?: string },
  prev?: unknown,
  next?: unknown,
) {
  await deps.repos.audit.add(buildAudit(deps, actor, action, entity, prev, next));
}
