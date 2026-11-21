export const SCRIPT_SRC_HOSTS: string[];
export function hashOf(body: string): string;
export function inlineScriptHashes(html: string): string[];
export function policyFor(html: string): string;
export function withCspMeta(html: string): string;
