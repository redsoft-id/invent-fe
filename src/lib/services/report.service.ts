import { canAccess } from '#lib/auth/permissions.ts';
import { readDb } from '#lib/services/storage.ts';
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

function requiredId(record: ApiRecord, field: string): string {
	const value = record[field];
	if (
		(typeof value !== 'string' && typeof value !== 'number') ||
		(typeof value === 'string' && !value.trim()) ||
		(typeof value === 'number' && !Number.isFinite(value))
	) {
		throw new Error(`GET /stock-balance returned an invalid "${field}" field.`);
	}
	return String(value);
}

function requiredString(record: ApiRecord, field: string): string {
	const value = record[field];
	if (typeof value !== 'string') {
		throw new Error(`GET /stock-balance returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredNumber(record: ApiRecord, field: string): number {
	const value = record[field];
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new Error(`GET /stock-balance returned an invalid "${field}" field.`);
	}
	return value;
}

function requiredBoolean(record: ApiRecord, field: string): boolean {
	const value = record[field];
	if (typeof value !== 'boolean') {
		throw new Error(`GET /stock-balance returned an invalid "${field}" field.`);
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

	const db = readDb();
	const divisionMap = new Map(db.divisions.map((d) => [d.id, d]));
	const itemMap = new Map(db.items.map((i) => [i.id, i]));
	const query = filters.search?.trim().toLowerCase() ?? '';
	const movementFilter = filters.movementType ?? 'all';

	// Preserve insertion index so newest appended rows break same-date ties consistently
	const indexed: { idx: number; entry: EnrichedLedgerEntry }[] = [];

	for (let idx = 0; idx < db.ledger.length; idx++) {
		const entry = db.ledger[idx];

		if (scopeDivisionId !== null && entry.divisionId !== scopeDivisionId) continue;
		if (movementFilter !== 'all' && entry.movementType !== movementFilter) continue;
		if (dateFrom && entry.date < dateFrom) continue;
		if (dateTo && entry.date > dateTo) continue;

		const div = divisionMap.get(entry.divisionId);
		const counterparty = entry.counterpartyDivisionId
			? divisionMap.get(entry.counterpartyDivisionId)
			: undefined;
		const item = itemMap.get(entry.itemId);

		const enriched: EnrichedLedgerEntry = {
			...entry,
			divisionCode: div?.code ?? '-',
			divisionName: div?.name ?? entry.divisionId,
			counterpartyDivisionName: counterparty?.name ?? null,
			itemSku: item?.sku ?? '-',
			itemName: item?.name ?? entry.itemId,
			itemUnit: item?.unit ?? '-',
			itemIsActive: item?.isActive ?? false
		};

		if (query) {
			const hit =
				enriched.refNo.toLowerCase().includes(query) ||
				enriched.itemSku.toLowerCase().includes(query) ||
				enriched.itemName.toLowerCase().includes(query) ||
				enriched.note.toLowerCase().includes(query) ||
				enriched.actorName.toLowerCase().includes(query) ||
				enriched.divisionName.toLowerCase().includes(query);
			if (!hit) continue;
		}

		indexed.push({ idx, entry: enriched });
	}

	return indexed
		.sort((a, b) => {
			const dateCmp = b.entry.date.localeCompare(a.entry.date);
			if (dateCmp !== 0) return dateCmp;
			return b.idx - a.idx;
		})
		.map((item) => item.entry);
}