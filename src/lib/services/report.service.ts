import { canAccess } from '#lib/auth/permissions.ts';
import { computeAllBalances, readDb } from '#lib/services/storage.ts';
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

export async function getStockBalanceReport(
	filters: StockBalanceFilter,
	actor: User
): Promise<EnrichedStockBalanceRow[]> {
	if (!canAccess(actor.role, 'report.balance')) {
		throw new Error('You do not have permission to view stock balances.');
	}

	const scopeDivisionId = resolveDivisionFilter(actor, filters.divisionId);
	if (scopeDivisionId === 'none') return [];

	const db = readDb();
	const divisionMap = new Map(db.divisions.map((d) => [d.id, d]));
	const itemMap = new Map(db.items.map((i) => [i.id, i]));

	const baseRows = computeAllBalances(db);
	const rowMap = new Map<string, StockBalanceRow>();
	for (const row of baseRows) {
		rowMap.set(`${row.divisionId}::${row.itemId}`, row);
	}

	// When showing zero-balance rows, include active (division x item) pairs with no ledger rows yet
	if (filters.includeZero) {
		const targetDivisions =
			scopeDivisionId !== null
				? db.divisions.filter((d) => d.id === scopeDivisionId)
				: db.divisions.filter((d) => d.isActive);
		const activeItems = db.items.filter((i) => i.isActive);

		for (const div of targetDivisions) {
			for (const item of activeItems) {
				const key = `${div.id}::${item.id}`;
				if (!rowMap.has(key)) {
					rowMap.set(key, {
						divisionId: div.id,
						itemId: item.id,
						onHand: 0,
						inTransitIn: 0,
						inTransitOut: 0
					});
				}
			}
		}
	}

	const query = filters.search?.trim().toLowerCase() ?? '';
	const results: EnrichedStockBalanceRow[] = [];

	for (const row of rowMap.values()) {
		if (scopeDivisionId !== null && row.divisionId !== scopeDivisionId) continue;

		const isCompletelyZero =
			row.onHand === 0 && row.inTransitIn === 0 && row.inTransitOut === 0;
		if (!filters.includeZero && isCompletelyZero) continue;

		if (filters.onlyInTransit && row.inTransitIn <= 0 && row.inTransitOut <= 0) continue;

		const div = divisionMap.get(row.divisionId);
		const item = itemMap.get(row.itemId);

		const enriched: EnrichedStockBalanceRow = {
			...row,
			divisionCode: div?.code ?? '-',
			divisionName: div?.name ?? row.divisionId,
			isCentral: div?.isCentral ?? false,
			itemSku: item?.sku ?? '-',
			itemName: item?.name ?? row.itemId,
			itemUnit: item?.unit ?? '-',
			itemIsActive: item?.isActive ?? false
		};

		if (query) {
			const hit =
				enriched.itemSku.toLowerCase().includes(query) ||
				enriched.itemName.toLowerCase().includes(query) ||
				enriched.itemUnit.toLowerCase().includes(query) ||
				enriched.divisionCode.toLowerCase().includes(query) ||
				enriched.divisionName.toLowerCase().includes(query);
			if (!hit) continue;
		}

		results.push(enriched);
	}

	return results.sort((a, b) => {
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