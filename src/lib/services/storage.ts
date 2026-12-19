import type {
	DatabaseState,
	Division,
	DocumentLine,
	DocumentType,
	InventoryDocument,
	Item,
	LedgerEntry,
	LedgerMovementType,
	StockBalanceRow,
	User
} from '#lib/types/models.ts';

export const STORAGE_KEY = 'stockflow_demo_db';
const SCHEMA_VERSION = 1;

const REF_PREFIX: Record<DocumentType, string> = {
	RECEIVE_STOCK: 'RCV',
	TRANSFER: 'SND',
	CONSUME: 'CON'
};

export function todayIsoDate(): string {
	return new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
}

export function createId(prefix: string): string {
	const id =
		typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
			? crypto.randomUUID()
			: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
	return `${prefix}-${id}`;
}

export function nextRefNo(db: DatabaseState, type: DocumentType): string {
	db.counters[type] += 1;
	const num = String(db.counters[type]).padStart(3, '0');
	return `${REF_PREFIX[type]}-${num}`;
}

export function buildLedgerRows(params: {
	date: string;
	refNo: string;
	documentId: string;
	movementType: LedgerMovementType;
	divisionId: string;
	counterpartyDivisionId: string | null;
	actorName: string;
	note: string;
	lines: DocumentLine[];
	direction: 1 | -1;
}): LedgerEntry[] {
	return params.lines.map((line) => ({
		id: createId('ldg'),
		date: params.date,
		refNo: params.refNo,
		documentId: params.documentId,
		movementType: params.movementType,
		divisionId: params.divisionId,
		counterpartyDivisionId: params.counterpartyDivisionId,
		itemId: line.itemId,
		qtyChange: line.qty * params.direction,
		actorName: params.actorName,
		note: params.note
	}));
}

/**
 * Single source of truth for on-hand quantities: sum of ledger rows.
 */
export function computeOnHandMap(
	ledger: LedgerEntry[],
	divisionId: string
): Record<string, number> {
	const map: Record<string, number> = {};
	for (const entry of ledger) {
		if (entry.divisionId !== divisionId) continue;
		map[entry.itemId] = (map[entry.itemId] ?? 0) + entry.qtyChange;
	}
	return map;
}

/**
 * Derives StockBalanceRow[] from the append-only ledger plus PENDING transfers,
 * so stock balances and documents can never drift out of sync.
 */
export function computeAllBalances(db: DatabaseState): StockBalanceRow[] {
	const rows = new Map<string, StockBalanceRow>();

	const getRow = (divisionId: string, itemId: string): StockBalanceRow => {
		const key = `${divisionId}::${itemId}`;
		let row = rows.get(key);
		if (!row) {
			row = { divisionId, itemId, onHand: 0, inTransitIn: 0, inTransitOut: 0 };
			rows.set(key, row);
		}
		return row;
	};

	for (const entry of db.ledger) {
		const row = getRow(entry.divisionId, entry.itemId);
		row.onHand += entry.qtyChange;
	}

	for (const doc of db.documents) {
		if (doc.type !== 'TRANSFER' || doc.status !== 'PENDING') continue;
		for (const line of doc.lines) {
			if (doc.fromDivisionId) {
				getRow(doc.fromDivisionId, line.itemId).inTransitOut += line.qty;
			}
			if (doc.toDivisionId) {
				getRow(doc.toDivisionId, line.itemId).inTransitIn += line.qty;
			}
		}
	}

	return Array.from(rows.values());
}

export function createSeedDatabase(): DatabaseState {
	const divisions: Division[] = [
		{ id: 'div-central', code: 'CTR', name: 'Central Warehouse', isCentral: true, isActive: true },
		{ id: 'div-ops', code: 'OPS', name: 'Operations', isCentral: false, isActive: true },
		{ id: 'div-mkt', code: 'MKT', name: 'Marketing', isCentral: false, isActive: true },
		{ id: 'div-it', code: 'ITD', name: 'IT Support', isCentral: false, isActive: true }
	];

	const users: User[] = [
		{
			id: 'usr-admin',
			name: 'Admin User',
			email: 'admin@stockflow.local',
			role: 'admin',
			divisionId: null,
			isActive: true
		},
		{
			id: 'usr-central',
			name: 'Warehouse Lead',
			email: 'central@stockflow.local',
			role: 'central',
			divisionId: 'div-central',
			isActive: true
		},
		{
			id: 'usr-ops',
			name: 'Ops Coordinator',
			email: 'ops@stockflow.local',
			role: 'staff',
			divisionId: 'div-ops',
			isActive: true
		},
		{
			id: 'usr-mkt',
			name: 'Marketing Staff',
			email: 'mkt@stockflow.local',
			role: 'staff',
			divisionId: 'div-mkt',
			isActive: true
		}
	];

	const items: Item[] = [
		{ id: 'itm-01', sku: 'A4-PPR', name: 'A4 Copy Paper', unit: 'ream', isActive: true },
		{ id: 'itm-02', sku: 'PEN-BLK', name: 'Black Ballpoint Pen', unit: 'box', isActive: true },
		{ id: 'itm-03', sku: 'TNR-HP85', name: 'LaserJet Toner Cartridge', unit: 'pcs', isActive: true },
		{ id: 'itm-04', sku: 'GLV-NIT', name: 'Nitrile Gloves (M)', unit: 'box', isActive: true },
		{ id: 'itm-05', sku: 'SAN-500', name: 'Hand Sanitizer 500ml', unit: 'bottle', isActive: true },
		{ id: 'itm-06', sku: 'TAP-PCK', name: 'Packing Tape 48mm', unit: 'roll', isActive: true },
		{ id: 'itm-07', sku: 'CBL-ETH', name: 'Cat6 Ethernet Cable 5m', unit: 'pcs', isActive: true },
		{ id: 'itm-08', sku: 'USB-C64', name: 'USB-C Flash Drive 64GB', unit: 'pcs', isActive: true },
		{ id: 'itm-09', sku: 'TSH-PLY', name: 'Facial Tissue Pack', unit: 'pack', isActive: true },
		// Inactive item kept so you can verify hidden dropdowns vs. preserved reports
		{ id: 'itm-10', sku: 'LBL-OLD', name: 'Legacy Thermal Label', unit: 'roll', isActive: false }
	];

	const doc1: InventoryDocument = {
		id: 'doc-seed-1',
		refNo: 'RCV-001',
		type: 'RECEIVE_STOCK',
		status: 'COMPLETED',
		date: '2026-12-10',
		note: 'Initial supplier restock',
		fromDivisionId: null,
		toDivisionId: 'div-central',
		lines: [
			{ itemId: 'itm-01', qty: 50 },
			{ itemId: 'itm-02', qty: 30 },
			{ itemId: 'itm-03', qty: 12 },
			{ itemId: 'itm-04', qty: 20 },
			{ itemId: 'itm-05', qty: 25 },
			{ itemId: 'itm-06', qty: 40 },
			{ itemId: 'itm-07', qty: 15 },
			{ itemId: 'itm-08', qty: 10 },
			{ itemId: 'itm-09', qty: 35 },
			{ itemId: 'itm-10', qty: 5 }
		],
		createdBy: 'Warehouse Lead'
	};

	const doc2: InventoryDocument = {
		id: 'doc-seed-2',
		refNo: 'SND-001',
		type: 'TRANSFER',
		status: 'RECEIVED',
		date: '2026-12-12',
		note: 'Weekly Operations replenishment',
		fromDivisionId: 'div-central',
		toDivisionId: 'div-ops',
		lines: [
			{ itemId: 'itm-01', qty: 10 },
			{ itemId: 'itm-04', qty: 6 },
			{ itemId: 'itm-06', qty: 8 },
			{ itemId: 'itm-10', qty: 2 }
		],
		createdBy: 'Warehouse Lead',
		resolvedBy: 'Ops Coordinator',
		resolvedAt: '2026-12-13T09:30:00.000Z'
	};

	const doc3: InventoryDocument = {
		id: 'doc-seed-3',
		refNo: 'CON-001',
		type: 'CONSUME',
		status: 'COMPLETED',
		date: '2026-12-14',
		note: 'Floor dispatch desk usage',
		fromDivisionId: 'div-ops',
		toDivisionId: null,
		lines: [
			{ itemId: 'itm-01', qty: 4 },
			{ itemId: 'itm-04', qty: 2 },
			{ itemId: 'itm-10', qty: 2 }
		],
		createdBy: 'Ops Coordinator'
	};

	// Starts PENDING so Division Staff sees Receive (1) right away on login
	const doc4: InventoryDocument = {
		id: 'doc-seed-4',
		refNo: 'SND-002',
		type: 'TRANSFER',
		status: 'PENDING',
		date: '2026-12-17',
		note: 'Restock crate #2 (awaiting confirmation)',
		fromDivisionId: 'div-central',
		toDivisionId: 'div-ops',
		lines: [
			{ itemId: 'itm-02', qty: 5 },
			{ itemId: 'itm-05', qty: 4 },
			{ itemId: 'itm-09', qty: 6 }
		],
		createdBy: 'Warehouse Lead'
	};

	const ledger: LedgerEntry[] = [
		...buildLedgerRows({
			date: doc1.date,
			refNo: doc1.refNo,
			documentId: doc1.id,
			movementType: 'RECEIVE_STOCK',
			divisionId: 'div-central',
			counterpartyDivisionId: null,
			actorName: doc1.createdBy,
			note: doc1.note,
			lines: doc1.lines,
			direction: 1
		}),
		...buildLedgerRows({
			date: doc2.date,
			refNo: doc2.refNo,
			documentId: doc2.id,
			movementType: 'SEND_OUT',
			divisionId: 'div-central',
			counterpartyDivisionId: 'div-ops',
			actorName: doc2.createdBy,
			note: doc2.note,
			lines: doc2.lines,
			direction: -1
		}),
		...buildLedgerRows({
			date: '2026-12-13',
			refNo: doc2.refNo,
			documentId: doc2.id,
			movementType: 'RECEIVE_IN',
			divisionId: 'div-ops',
			counterpartyDivisionId: 'div-central',
			actorName: doc2.resolvedBy ?? 'Ops Coordinator',
			note: doc2.note,
			lines: doc2.lines,
			direction: 1
		}),
		...buildLedgerRows({
			date: doc3.date,
			refNo: doc3.refNo,
			documentId: doc3.id,
			movementType: 'CONSUME',
			divisionId: 'div-ops',
			counterpartyDivisionId: null,
			actorName: doc3.createdBy,
			note: doc3.note,
			lines: doc3.lines,
			direction: -1
		}),
		...buildLedgerRows({
			date: doc4.date,
			refNo: doc4.refNo,
			documentId: doc4.id,
			movementType: 'SEND_OUT',
			divisionId: 'div-central',
			counterpartyDivisionId: 'div-ops',
			actorName: doc4.createdBy,
			note: doc4.note,
			lines: doc4.lines,
			direction: -1
		})
	];

	return {
		schemaVersion: SCHEMA_VERSION,
		divisions,
		users,
		items,
		documents: [doc1, doc2, doc3, doc4],
		ledger,
		counters: {
			RECEIVE_STOCK: 1,
			TRANSFER: 2,
			CONSUME: 1
		}
	};
}

export function readDb(): DatabaseState {
	if (typeof localStorage === 'undefined') {
		return createSeedDatabase();
	}

	const raw = localStorage.getItem(STORAGE_KEY);
	if (!raw) {
		const seed = createSeedDatabase();
		writeDb(seed);
		return seed;
	}

	try {
		const parsed = JSON.parse(raw) as DatabaseState;
		if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) {
			const seed = createSeedDatabase();
			writeDb(seed);
			return seed;
		}
		return parsed;
	} catch {
		const seed = createSeedDatabase();
		writeDb(seed);
		return seed;
	}
}

export function writeDb(db: DatabaseState): void {
	if (typeof localStorage === 'undefined') return;
	localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

export function updateDb<T>(updater: (db: DatabaseState) => T): T {
	const db = readDb();
	const result = updater(db);
	writeDb(db);
	return result;
}

export function resetDemoData(): DatabaseState {
	const seed = createSeedDatabase();
	writeDb(seed);
	return seed;
}