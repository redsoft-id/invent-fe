import { getUsers } from '#lib/services/master.service.ts';
import type { LedgerMovementType, Role, User } from '#lib/types/models.ts';

export interface DashboardMovement {
	id: string;
	date: string;
	refNo: string;
	movementType: LedgerMovementType;
	itemId: string;
	sku: string;
	itemName: string;
	unit: string;
	divisionId: string;
	divisionName: string;
	qtyChange: number;
	actorName: string;
}

interface DashboardScope<R extends Role> {
	role: R;
	divisionId: string | null;
	divisionName: string;
}

interface AdminDashboardMetrics {
	active_items_count: number;
	active_divisions_count: number;
	pending_transfers_count: number;
	zero_balance_items_count: number;
}

interface CentralDashboardMetrics {
	central_units_on_hand: number;
	pending_transfers_count: number;
	units_in_transit: number;
	supplier_receipt_count: number;
}

export interface StaffDashboardMetrics {
	pending_receive_count: number;
	skus_in_stock: number;
	units_on_hand: number;
	consumption_docs_count: number;
}

export type DashboardData =
	| {
			scope: DashboardScope<'admin'>;
			metrics: AdminDashboardMetrics;
			recentMovements: DashboardMovement[];
	  }
	| {
			scope: DashboardScope<'central'>;
			metrics: CentralDashboardMetrics;
			recentMovements: DashboardMovement[];
	  }
	| {
			scope: DashboardScope<'staff'>;
			metrics: StaffDashboardMetrics;
			recentMovements: DashboardMovement[];
	  };

type ApiRecord = Record<string, unknown>;

function isRecord(value: unknown): value is ApiRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredId(record: ApiRecord, field: string): string {
	const value = record[field];
	if (
		(typeof value !== 'string' && typeof value !== 'number') ||
		(typeof value === 'string' && !value.trim()) ||
		(typeof value === 'number' && !Number.isFinite(value))
	) {
		throw new Error(`GET /dashboard returned an invalid "${field}" field.`);
	}
	return String(value);
}

function requiredString(record: ApiRecord, field: string): string {
	const value = record[field];
	if (typeof value !== 'string') {
		throw new Error(`GET /dashboard returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredNumber(record: ApiRecord, field: string): number {
	const value = record[field];
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new Error(`GET /dashboard returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredMetricNumber(record: ApiRecord, field: string): number {
	const value = record[field];
	const numericString =
		typeof value === 'string' &&
		/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim());
	const numberValue =
		typeof value === 'number'
			? value
			: numericString
				? Number(value)
				: Number.NaN;
	if (!Number.isFinite(numberValue)) {
		throw new Error(`GET /dashboard returned an invalid "${field}" field.`);
	}
	return numberValue;
}

function parseMetrics(value: unknown, fields: string[]): ApiRecord {
	if (!isRecord(value)) {
		throw new Error('GET /dashboard returned an invalid "metrics" field.');
	}

	const metrics: ApiRecord = {};
	for (const field of fields) {
		metrics[field] = requiredMetricNumber(value, field);
	}
	return metrics;
}

function parseMovement(value: unknown): DashboardMovement {
	if (!isRecord(value)) {
		throw new Error('GET /dashboard returned an invalid movement row.');
	}

	const movementType = requiredString(value, 'movement_type');
	if (
		movementType !== 'RECEIVE_STOCK' &&
		movementType !== 'SEND_OUT' &&
		movementType !== 'RECEIVE_IN' &&
		movementType !== 'SEND_CANCEL_RETURN' &&
		movementType !== 'CONSUME'
	) {
		throw new Error('GET /dashboard returned an unsupported "movement_type" field.');
	}

	return {
		id: requiredId(value, 'id'),
		date: requiredString(value, 'date'),
		refNo: requiredString(value, 'ref_no'),
		movementType,
		itemId: requiredId(value, 'item_id'),
		sku: requiredString(value, 'sku'),
		itemName: requiredString(value, 'item_name'),
		unit: requiredString(value, 'unit'),
		divisionId: requiredId(value, 'division_id'),
		divisionName: requiredString(value, 'division_name'),
		qtyChange: requiredNumber(value, 'qty_change'),
		actorName: requiredString(value, 'actor_name')
	};
}

export async function getDashboardData(
	user: User
): Promise<DashboardData> {
	const apiUsers = await getUsers();
	const apiUser = apiUsers.find(
		(candidate) => candidate.email.toLowerCase() === user.email.toLowerCase()
	);
	if (!apiUser || !apiUser.isActive) {
		throw new Error('Your active account was not found by the dashboard API.');
	}
	if (apiUser.role !== user.role) {
		throw new Error('Your account role does not match the dashboard API user record.');
	}

	let divisionId: number | null = null;
	if (apiUser.divisionId !== null) {
		divisionId = Number(apiUser.divisionId);
		if (!Number.isSafeInteger(divisionId) || divisionId <= 0) {
			throw new Error('The dashboard API user has an invalid numeric division ID.');
		}
	} else if (apiUser.role !== 'admin') {
		throw new Error('The dashboard API user is missing a numeric division ID.');
	}

	const params = new URLSearchParams({ role: apiUser.role });
	if (divisionId !== null) params.set('division_id', String(divisionId));

	const endpoint = `/api/dashboard?${params.toString()}`;
	const response = await fetch(endpoint);
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`GET ${endpoint} failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}

	const payload: unknown = await response.json();
	if (!isRecord(payload) || !isRecord(payload.scope)) {
		throw new Error('GET /dashboard must return an object with a scope.');
	}

	const scopeRecord = payload.scope;
	const responseRole = requiredString(scopeRecord, 'role');
	if (responseRole !== 'admin' && responseRole !== 'central' && responseRole !== 'staff') {
		throw new Error('GET /dashboard returned an unsupported "role" field.');
	}

	const responseDivisionId =
		scopeRecord.division_id === null
			? null
			: requiredId(scopeRecord, 'division_id');
	if (!Array.isArray(payload.recent_movements)) {
		throw new Error('GET /dashboard returned an invalid "recent_movements" field.');
	}

	if (responseRole === 'admin') {
		const metrics = parseMetrics(payload.metrics, [
			'active_items_count',
			'active_divisions_count',
			'pending_transfers_count',
			'zero_balance_items_count'
		]);
		return {
			scope: {
				role: responseRole,
				divisionId: responseDivisionId,
				divisionName: requiredString(scopeRecord, 'division_name')
			},
			metrics: {
				active_items_count: requiredNumber(metrics, 'active_items_count'),
				active_divisions_count: requiredNumber(metrics, 'active_divisions_count'),
				pending_transfers_count: requiredNumber(metrics, 'pending_transfers_count'),
				zero_balance_items_count: requiredNumber(metrics, 'zero_balance_items_count')
			},
			recentMovements: payload.recent_movements.map(parseMovement)
		};
	} else if (responseRole === 'central') {
		const metrics = parseMetrics(payload.metrics, [
			'central_units_on_hand',
			'pending_transfers_count',
			'units_in_transit',
			'supplier_receipt_count'
		]);
		return {
			scope: {
				role: responseRole,
				divisionId: responseDivisionId,
				divisionName: requiredString(scopeRecord, 'division_name')
			},
			metrics: {
				central_units_on_hand: requiredNumber(metrics, 'central_units_on_hand'),
				pending_transfers_count: requiredNumber(metrics, 'pending_transfers_count'),
				units_in_transit: requiredNumber(metrics, 'units_in_transit'),
				supplier_receipt_count: requiredNumber(metrics, 'supplier_receipt_count')
			},
			recentMovements: payload.recent_movements.map(parseMovement)
		};
	} else {
		const metrics = parseMetrics(payload.metrics, [
			'pending_receive_count',
			'skus_in_stock',
			'units_on_hand',
			'consumption_docs_count'
		]);
		return {
			scope: {
				role: responseRole,
				divisionId: responseDivisionId,
				divisionName: requiredString(scopeRecord, 'division_name')
			},
			metrics: {
				pending_receive_count: requiredNumber(metrics, 'pending_receive_count'),
				skus_in_stock: requiredNumber(metrics, 'skus_in_stock'),
				units_on_hand: requiredNumber(metrics, 'units_on_hand'),
				consumption_docs_count: requiredNumber(metrics, 'consumption_docs_count')
			},
			recentMovements: payload.recent_movements.map(parseMovement)
		};
	}
}
