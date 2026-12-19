import type { Role } from '#lib/types/models.ts';

export type RouteKey =
	| 'dashboard'
	| 'master.users'
	| 'master.divisions'
	| 'master.items'
	| 'tx.receive-stock'
	| 'tx.send'
	| 'tx.receive'
	| 'tx.cancel-receive'
	| 'tx.consume-stock'
	| 'report.balance'
	| 'report.ledger';

export const ROLE_PERMISSIONS: Record<Role, Set<RouteKey>> = {
	admin: new Set([
		'dashboard',
		'master.users',
		'master.divisions',
		'master.items',
		'tx.receive-stock',
		'tx.send',
		'tx.receive',
		'tx.cancel-receive',
		'tx.consume-stock',
		'report.balance',
		'report.ledger'
	]),
	central: new Set([
		'dashboard',
		'tx.receive-stock',
		'tx.send',
		'report.balance',
		'report.ledger'
	]),
	staff: new Set([
		'dashboard',
		'tx.receive',
		'tx.cancel-receive',
		'tx.consume-stock',
		'report.balance',
		'report.ledger'
	])
};

export function canAccess(role: Role, key: RouteKey): boolean {
	return ROLE_PERMISSIONS[role].has(key);
}