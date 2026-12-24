import { canAccess } from '#lib/auth/permissions.ts';
import type {
	LedgerEntry,
	LedgerMovementType,
	StockBalanceRow,
	User
} from '#lib/types/models.ts';

export interface StockBalanceFilter {
	divisionId?: string; // 'all' or specific divisionId (ignored for staff)
	search?: string;
	onlyInTransit?: boolean;
	includeZero?: boolean;
}

export interface EnrichedStockBalanceRow extends StockBalanceRow {
	divisionCode: string;
	divisionName: string;
	isCentral: boolean;
	itemSku: string;
	itemName: string;
	itemUnit: string;
	itemIsActive: boolean;
}

export interface MovementLedgerFilter {
	divisionId?: string; // 'all' or specific divisionId (ignored for staff)
	movementType?: 'all' | LedgerMovementType;
	dateFrom?: string; // YYYY-MM-DD
	dateTo?: string; // YYYY-MM-DD
	search?: string;
}

export interface EnrichedLedgerEntry extends LedgerEntry {
	divisionCode: string;
	divisionName: string;
	counterpartyDivisionName: string | null;
	itemSku: string;
	itemName: string;
	itemUnit: string;
	itemIsActive: boolean;
}

function resolveDivisionFilter(actor: User, requested?: string): string | null | 'none' {
	if (actor.role === 'staff') {
		return actor.divisionId ?? 'none';
	}
	if (requested && requested !== 'all') {
		return requested;
	}
	return null;
}

type ApiRecord = Record<string, unknown>;

function isApiRecord(value: unknown): value is ApiRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredId(record: ApiRecord, field: string, endpoint = 'stock-balance'): string {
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

function requiredString(record: ApiRecord, field: string, endpoint = 'stock-balance'): string {
	const value = record[field];
	if (typeof value !== 'string') {
		throw new Error(`GET /${endpoint} returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredNumber(record: ApiRecord, field: string, endpoint = 'stock-balance'): number {
	const value = record[field];
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new Error(`GET /${endpoint} returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredBoolean(record: ApiRecord, field: string, endpoint = 'stock-balance'): boolean {
	const value = record[field];
	if (typeof value !== 'boolean') {
		throw new Error(`GET /${endpoint} returned an invalid "${field}" field.`);
	}
	return value;
}

export async function getStockBalanceReport(
	filters: StockBalanceFilter,
	actor: User
): Promise<EnrichedStockBalanceRow[]> {
	if (!canAccess(actor.role, 'report.balance')) {
		throw new Error('You do not have permission to view stock balances.');
	}

	const scopeDivisionId = resolveDivisionFilter(actor, filters.divisionId);
	if (scopeDivisionId === 'none') return [];

	const params = new URLSearchParams();
	if (scopeDivisionId !== null) params.set('division_id', scopeDivisionId);
	const search = filters.search?.trim() ?? '';
	if (search) params.set('search', search);
	if (filters.onlyInTransit) params.set('only_in_transit', 'true');
	if (filters.includeZero) params.set('include_zero', 'true');

	const queryString = params.toString();
	const endpoint = `stock-balance${queryString ? `?${queryString}` : ''}`;
	const response = await fetch(`/api/${endpoint}`);
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`GET /${endpoint} failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}

	const payload: unknown = await response.json();
	if (!Array.isArray(payload) || !payload.every(isApiRecord)) {
		throw new Error(`GET /${endpoint} must return an array of objects.`);
	}

	const query = search.toLowerCase();
	return payload
		.map((record): EnrichedStockBalanceRow => ({
			divisionId: requiredId(record, 'division_id'),
			itemId: requiredId(record, 'item_id'),
			onHand: requiredNumber(record, 'qty_on_hand'),
			inTransitIn: requiredNumber(record, 'qty_intransit_in'),
			inTransitOut: requiredNumber(record, 'qty_intransit_out'),
			divisionCode: requiredString(record, 'division_code'),
			divisionName: requiredString(record, 'division_name'),
			isCentral: requiredBoolean(record, 'is_central'),
			itemSku: requiredString(record, 'sku'),
			itemName: requiredString(record, 'item_name'),
			itemUnit: requiredString(record, 'unit'),
			itemIsActive: requiredBoolean(record, 'is_active')
		}))
		.filter((row) => {
			if (scopeDivisionId !== null && row.divisionId !== scopeDivisionId) return false;
			if (
				!filters.includeZero &&
				row.onHand === 0 &&
				row.inTransitIn === 0 &&
				row.inTransitOut === 0
			) {
				return false;
			}
			if (filters.onlyInTransit && row.inTransitIn <= 0 && row.inTransitOut <= 0) {
				return false;
			}
			if (!query) return true;
			return [
				row.itemSku,
				row.itemName,
				row.itemUnit,
				row.divisionCode,
				row.divisionName
			].some((value) => value.toLowerCase().includes(query));
		})
		.sort((a, b) => {
			if (a.isCentral !== b.isCentral) return a.isCentral ? -1 : 1;
			const divCmp = a.divisionName.localeCompare(b.divisionName);
			if (divCmp !== 0) return divCmp;
			return a.itemName.localeCompare(b.itemName);
		});
}

export async function getMovementLedgerReport(
	filters: MovementLedgerFilter,
	actor: User
): Promise<EnrichedLedgerEntry[]> {
	if (!canAccess(actor.role, 'report.ledger')) {
		throw new Error('You do not have permission to view the movement ledger.');
	}

	const scopeDivisionId = resolveDivisionFilter(actor, filters.divisionId);
	if (scopeDivisionId === 'none') return [];

	const dateFrom = filters.dateFrom?.trim() ?? '';
	const dateTo = filters.dateTo?.trim() ?? '';
	if (dateFrom && dateTo && dateFrom > dateTo) {
		return [];
	}

	const params = new URLSearchParams();
	if (scopeDivisionId !== null) params.set('division_id', scopeDivisionId);
	if (filters.movementType && filters.movementType !== 'all') {
		params.set('movement_type', filters.movementType);
	}
	if (dateFrom) params.set('date_from', dateFrom);
	if (dateTo) params.set('date_to', dateTo);
	const search = filters.search?.trim() ?? '';
	if (search) params.set('search', search);

	const queryString = params.toString();
	const resource = 'stock-movement-ledger';
	const endpoint = `${resource}${queryString ? `?${queryString}` : ''}`;
	const response = await fetch(`/api/${endpoint}`);
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`GET /${endpoint} failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}

	const payload: unknown = await response.json();
	if (!Array.isArray(payload) || !payload.every(isApiRecord)) {
		throw new Error(`GET /${endpoint} must return an array of objects.`);
	}

	const entries = payload.map((record): EnrichedLedgerEntry => {
		const movementType = requiredString(record, 'movement_type', resource);
		if (
			movementType !== 'RECEIVE_STOCK' &&
			movementType !== 'SEND_OUT' &&
			movementType !== 'RECEIVE_IN' &&
			movementType !== 'SEND_CANCEL_RETURN' &&
			movementType !== 'CONSUME'
		) {
			throw new Error(`GET /${resource} returned an unsupported "movement_type" field.`);
		}

		const counterpartyDivisionId =
			record.counterparty_division_id === null
				? null
				: requiredId(record, 'counterparty_division_id', resource);

		return {
			id: requiredId(record, 'id', resource),
			date: requiredString(record, 'date', resource),
			refNo: requiredString(record, 'ref_no', resource),
			documentId: requiredId(record, 'document_id', resource),
			movementType,
			divisionId: requiredId(record, 'division_id', resource),
			counterpartyDivisionId,
			itemId: requiredId(record, 'item_id', resource),
			qtyChange: requiredNumber(record, 'qty_change', resource),
			actorName: requiredString(record, 'actor_name', resource),
			note: requiredString(record, 'note', resource),
			divisionCode: requiredString(record, 'division_code', resource),
			divisionName: requiredString(record, 'division_name', resource),
			counterpartyDivisionName:
				record.counterparty_division_name === null
					? null
					: requiredString(record, 'counterparty_division_name', resource),
			itemSku: requiredString(record, 'sku', resource),
			itemName: requiredString(record, 'item_name', resource),
			itemUnit: requiredString(record, 'unit', resource),
			itemIsActive: requiredBoolean(record, 'is_active', resource)
		};
	});

	return entries
		.filter((entry) => scopeDivisionId === null || entry.divisionId === scopeDivisionId)
		.sort((a, b) => b.date.localeCompare(a.date));
}