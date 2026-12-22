import { canAccess } from '#lib/auth/permissions.ts';
import { computeAllBalances, createId, readDb, updateDb } from '#lib/services/storage.ts';
import type { Division, Item, Role, User } from '#lib/types/models.ts';

export interface DivisionInput {
	id?: string;
	code: string;
	name: string;
	isCentral: boolean;
}

export interface DivisionSummary extends Division {
	activeUserCount: number;
	totalOnHand: number;
	pendingTransferCount: number;
}

export interface ItemInput {
	id?: string;
	sku: string;
	name: string;
	unit: string;
}

export interface ItemSummary extends Item {
	totalOnHand: number;
	totalInTransit: number;
}

export interface UserInput {
	id?: string;
	name: string;
	email: string;
	role: Role;
	divisionId: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const API_BASE_PATH = '/api';

type ApiRecord = Record<string, unknown>;

function isRecord(value: unknown): value is ApiRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function getApiRecords(endpoint: string): Promise<ApiRecord[]> {
	const response = await fetch(`${API_BASE_PATH}/${endpoint}`);
	if (!response.ok) {
		throw new Error(`GET /${endpoint} failed (${response.status} ${response.statusText}).`);
	}

	const payload: unknown = await response.json();
	if (!Array.isArray(payload) || !payload.every(isRecord)) {
		throw new Error(`GET /${endpoint} must return an array of objects.`);
	}
	return payload;
}

function requiredString(record: ApiRecord, field: string, endpoint: string): string {
	const value = record[field];
	if (typeof value !== 'string' || !value.trim()) {
		throw new Error(`GET /${endpoint} returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredId(record: ApiRecord, field: string, endpoint: string): string {
	const value = record[field];
	if (
		(typeof value !== 'string' && typeof value !== 'number') ||
		(typeof value === 'string' && !value.trim()) ||
		(typeof value === 'number' && !Number.isFinite(value))
	) {
		throw new Error(`GET /${endpoint} returned an invalid "${field}" field.`);
	}
	return String(value);
}

function requiredBoolean(record: ApiRecord, field: string, endpoint: string): boolean {
	const value = record[field];
	if (typeof value !== 'boolean') {
		throw new Error(`GET /${endpoint} returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredRole(record: ApiRecord): Role {

	console.log('record:', record);
	
	switch (requiredString(record, 'role', 'users')) {
		case 'admin':
			return 'admin';
		case 'central':
			return 'central';
		case 'staff':
			return 'staff';
		default:
			throw new Error('GET /users returned an unsupported "role" field.');
	}
}

function assertMasterAccess(
	actor: User,
	key: 'master.divisions' | 'master.items' | 'master.users',
	actionLabel: string
): void {
	if (!canAccess(actor.role, key)) {
		throw new Error(`You do not have permission to manage ${actionLabel}.`);
	}
}

// ---------------------------------------------------------------------------
// Divisions
// ---------------------------------------------------------------------------

export async function getDivisions(): Promise<Division[]> {
	const records = await getApiRecords('divisions');
	return records
		.map((record) => ({
			id: requiredId(record, 'division_id', 'divisions'),
			code: requiredString(record, 'code', 'divisions'),
			name: requiredString(record, 'name', 'divisions'),
			isCentral: requiredBoolean(record, 'is_central', 'divisions'),
			isActive: requiredBoolean(record, 'is_active', 'divisions')
		}))
		.sort((a, b) => {
			if (a.isCentral !== b.isCentral) return a.isCentral ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
}

export async function getDivisionSummaries(): Promise<DivisionSummary[]> {
	const db = readDb();
	const balances = computeAllBalances(db);
	const [divisions, users] = await Promise.all([getDivisions(), getUsers()]);

	const onHandByDiv = new Map<string, number>();
	for (const row of balances) {
		onHandByDiv.set(row.divisionId, (onHandByDiv.get(row.divisionId) ?? 0) + row.onHand);
	}

	const activeUsersByDiv = new Map<string, number>();
	for (const user of users) {
		if (user.isActive && user.divisionId) {
			activeUsersByDiv.set(user.divisionId, (activeUsersByDiv.get(user.divisionId) ?? 0) + 1);
		}
	}

	const pendingByDiv = new Map<string, number>();
	for (const doc of db.documents) {
		if (doc.type !== 'TRANSFER' || doc.status !== 'PENDING') continue;
		if (doc.fromDivisionId) {
			pendingByDiv.set(doc.fromDivisionId, (pendingByDiv.get(doc.fromDivisionId) ?? 0) + 1);
		}
		if (doc.toDivisionId) {
			pendingByDiv.set(doc.toDivisionId, (pendingByDiv.get(doc.toDivisionId) ?? 0) + 1);
		}
	}

	return divisions.map((div) => ({
			...div,
			activeUserCount: activeUsersByDiv.get(div.id) ?? 0,
			totalOnHand: onHandByDiv.get(div.id) ?? 0,
			pendingTransferCount: pendingByDiv.get(div.id) ?? 0
	}));
}

export async function saveDivision(input: DivisionInput, actor: User): Promise<Division> {
	assertMasterAccess(actor, 'master.divisions', 'divisions');

	const code = input.code.trim().toUpperCase();
	const name = input.name.trim();
	if (!code) throw new Error('Division code is required.');
	if (!name) throw new Error('Division name is required.');

	return updateDb((db) => {
		const duplicate = db.divisions.find(
			(d) => d.code.toLowerCase() === code.toLowerCase() && d.id !== input.id
		);
		if (duplicate) {
			throw new Error(`Division code "${code}" is already used by ${duplicate.name}.`);
		}

		if (input.id) {
			const existing = db.divisions.find((d) => d.id === input.id);
			if (!existing) throw new Error('Division not found.');

			if (existing.isCentral && !input.isCentral) {
				throw new Error('Cannot remove the Central flag from the Central Warehouse.');
			}
			if (!existing.isCentral && input.isCentral) {
				const otherCentral = db.divisions.find((d) => d.isCentral && d.id !== existing.id);
				if (otherCentral) {
					throw new Error(
						`Only one Central Warehouse is allowed (${otherCentral.name} is already Central).`
					);
				}
			}

			existing.code = code;
			existing.name = name;
			existing.isCentral = input.isCentral;
			return { ...existing };
		}

		if (input.isCentral && db.divisions.some((d) => d.isCentral)) {
			throw new Error('Only one Central Warehouse division is allowed.');
		}

		const created: Division = {
			id: createId('div'),
			code,
			name,
			isCentral: input.isCentral,
			isActive: true
		};
		db.divisions.push(created);
		return { ...created };
	});
}

export async function setDivisionActive(
	id: string,
	isActive: boolean,
	actor: User
): Promise<Division> {
	assertMasterAccess(actor, 'master.divisions', 'divisions');

	return updateDb((db) => {
		const division = db.divisions.find((d) => d.id === id);
		if (!division) throw new Error('Division not found.');

		if (!isActive) {
			if (division.isCentral) {
				throw new Error('Central Warehouse cannot be deactivated.');
			}
			const hasActiveUsers = db.users.some((u) => u.divisionId === id && u.isActive);
			if (hasActiveUsers) {
				throw new Error(
					`Reassign or deactivate active users in ${division.name} before deactivating it.`
				);
			}
			const hasPendingTransfers = db.documents.some(
				(doc) =>
					doc.type === 'TRANSFER' &&
					doc.status === 'PENDING' &&
					(doc.fromDivisionId === id || doc.toDivisionId === id)
			);
			if (hasPendingTransfers) {
				throw new Error(
					`Resolve pending In-Transit transfers for ${division.name} before deactivating it.`
				);
			}
		}

		division.isActive = isActive;
		return { ...division };
	});
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export async function getItemSummaries(): Promise<ItemSummary[]> {
	const db = readDb();
	const balances = computeAllBalances(db);
	const records = await getApiRecords('items');

	const onHandByItem = new Map<string, number>();
	const inTransitByItem = new Map<string, number>();
	for (const row of balances) {
		onHandByItem.set(row.itemId, (onHandByItem.get(row.itemId) ?? 0) + row.onHand);
		// Count inTransitIn only (inTransitOut mirrors the same pending transfer)
		inTransitByItem.set(row.itemId, (inTransitByItem.get(row.itemId) ?? 0) + row.inTransitIn);
	}

	return records
		.map((record) => ({
			id: requiredId(record, 'item_id', 'items'),
			sku: requiredString(record, 'sku', 'items'),
			name: requiredString(record, 'item_name', 'items'),
			unit: requiredString(record, 'unit', 'items'),
			isActive: requiredBoolean(record, 'is_active', 'items')
		}))
		.sort((a, b) => a.name.localeCompare(b.name))
		.map((item) => ({
			...item,
			totalOnHand: onHandByItem.get(item.id) ?? 0,
			totalInTransit: inTransitByItem.get(item.id) ?? 0
		}));
}

export async function saveItem(input: ItemInput, actor: User): Promise<Item> {
	assertMasterAccess(actor, 'master.items', 'items');

	const sku = input.sku.trim().toUpperCase();
	const name = input.name.trim();
	const unit = input.unit.trim();
	if (!sku) throw new Error('SKU / code is required.');
	if (!name) throw new Error('Item name is required.');
	if (!unit) throw new Error('Unit of measure is required.');

	return updateDb((db) => {
		const duplicate = db.items.find(
			(i) => i.sku.toLowerCase() === sku.toLowerCase() && i.id !== input.id
		);
		if (duplicate) {
			throw new Error(`SKU "${sku}" is already used by ${duplicate.name}.`);
		}

		if (input.id) {
			const existing = db.items.find((i) => i.id === input.id);
			if (!existing) throw new Error('Item not found.');

			existing.sku = sku;
			existing.name = name;
			existing.unit = unit;
			return { ...existing };
		}

		const created: Item = {
			id: createId('itm'),
			sku,
			name,
			unit,
			isActive: true
		};
		db.items.push(created);
		return { ...created };
	});
}

export async function setItemActive(id: string, isActive: boolean, actor: User): Promise<Item> {
	assertMasterAccess(actor, 'master.items', 'items');

	return updateDb((db) => {
		const item = db.items.find((i) => i.id === id);
		if (!item) throw new Error('Item not found.');

		item.isActive = isActive;
		return { ...item };
	});
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export async function getUsers(): Promise<User[]> {
	const records = await getApiRecords('users');
	console.log('getUsers() => records:', records);

	return records
		.map((record) => {
			const divisionId = record.division_id;
			if (
				divisionId !== null &&
				(typeof divisionId !== 'string' && typeof divisionId !== 'number')
			) {
				throw new Error('GET /users returned an invalid "division_id" field.');
			}

			return {
				id: requiredId(record, 'user_id', 'users'),
				name: requiredString(record, 'full_name', 'users'),
				email: requiredString(record, 'email', 'users'),
				role: requiredRole(record),
				divisionId: divisionId === null ? null : String(divisionId),
				isActive: requiredBoolean(record, 'is_active', 'users')
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveUser(input: UserInput, actor: User): Promise<User> {
	assertMasterAccess(actor, 'master.users', 'users');

	const name = input.name.trim();
	const email = input.email.trim().toLowerCase();
	if (!name) throw new Error('Full name is required.');
	if (!email || !EMAIL_PATTERN.test(email)) {
		throw new Error('Enter a valid email address.');
	}

	return updateDb((db) => {
		const duplicate = db.users.find(
			(u) => u.email.toLowerCase() === email && u.id !== input.id
		);
		if (duplicate) {
			throw new Error(`Email "${email}" is already used by ${duplicate.name}.`);
		}

		const existing = input.id ? db.users.find((u) => u.id === input.id) : undefined;
		if (input.id && !existing) {
			throw new Error('User not found.');
		}

		if (existing) {
			if (existing.id === actor.id && input.role !== 'admin') {
				throw new Error('You cannot change your own Admin role.');
			}
			if (existing.role === 'admin' && existing.isActive && input.role !== 'admin') {
				const otherAdmins = db.users.filter(
					(u) => u.id !== existing.id && u.role === 'admin' && u.isActive
				);
				if (otherAdmins.length === 0) {
					throw new Error('At least one active Admin account is required.');
				}
			}
		}

		let resolvedDivisionId: string | null = null;

		if (input.role === 'central') {
			const central = db.divisions.find((d) => d.isCentral && d.isActive);
			if (!central) {
				throw new Error('No active Central Warehouse division is configured.');
			}
			resolvedDivisionId = central.id;
		} else if (input.role === 'staff') {
			if (!input.divisionId) {
				throw new Error('Select a division for Division Staff.');
			}
			const division = db.divisions.find((d) => d.id === input.divisionId);
			if (!division || division.isCentral) {
				throw new Error('Division Staff must belong to an operational division.');
			}
			const keepingSameInactive =
				existing && !existing.isActive && existing.divisionId === division.id;
			if (!division.isActive && !keepingSameInactive) {
				throw new Error('Select an active operational division.');
			}
			resolvedDivisionId = division.id;
		}

		if (existing) {
			existing.name = name;
			existing.email = email;
			existing.role = input.role;
			existing.divisionId = resolvedDivisionId;
			return { ...existing };
		}

		const created: User = {
			id: createId('usr'),
			name,
			email,
			role: input.role,
			divisionId: resolvedDivisionId,
			isActive: true
		};
		db.users.push(created);
		return { ...created };
	});
}

export async function setUserActive(id: string, isActive: boolean, actor: User): Promise<User> {
	assertMasterAccess(actor, 'master.users', 'users');

	return updateDb((db) => {
		const user = db.users.find((u) => u.id === id);
		if (!user) throw new Error('User not found.');

		if (!isActive) {
			if (user.id === actor.id) {
				throw new Error('You cannot deactivate your own account.');
			}
			if (user.role === 'admin' && user.isActive) {
				const otherAdmins = db.users.filter(
					(u) => u.id !== user.id && u.role === 'admin' && u.isActive
				);
				if (otherAdmins.length === 0) {
					throw new Error('At least one active Admin account is required.');
				}
			}
		} else if (user.role !== 'admin') {
			const division = db.divisions.find((d) => d.id === user.divisionId && d.isActive);
			if (!division) {
				throw new Error(
					'Reassign this user to an active division before reactivating the account.'
				);
			}
		}

		user.isActive = isActive;
		return { ...user };
	});
}