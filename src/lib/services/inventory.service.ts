import { canAccess } from '#lib/auth/permissions.ts';
import type {
	ConsumeStockInput,
	DatabaseState,
	DocumentLine,
	InventoryDocument,
	Item,
	SendTransferInput,
	User
} from '#lib/types/models.ts';
import {
	buildLedgerRows,
	computeOnHandMap,
	createId,
	nextRefNo,
	readDb,
	todayIsoDate,
	updateDb
} from '#lib/services/storage.ts';

interface ReceiveStockInput {
	toDivisionId: string;
	date: string;
	note: string;
	refNumber: string;
	lines: DocumentLine[];
}

const API_BASE_PATH = '/api';

function isApiRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateAndNormalizeLines(
	db: DatabaseState,
	lines: DocumentLine[]
): { normalized: DocumentLine[]; itemMap: Map<string, Item> } {
	if (!lines.length) {
		throw new Error('Add at least one item line.');
	}

	const itemMap = new Map(db.items.map((item) => [item.id, item]));
	const seen = new Set<string>();
	const normalized: DocumentLine[] = [];

	for (const line of lines) {
		const item = itemMap.get(line.itemId);
		if (!item || !item.isActive) {
			throw new Error('Selected item is missing or inactive.');
		}
		if (seen.has(line.itemId)) {
			throw new Error(`Duplicate item "${item.name}". Combine quantities on one row.`);
		}
		if (!Number.isFinite(line.qty) || line.qty <= 0) {
			throw new Error(`Quantity for "${item.name}" must be greater than 0.`);
		}
		seen.add(line.itemId);
		normalized.push({ itemId: line.itemId, qty: line.qty });
	}

	return { normalized, itemMap };
}

function assertSufficientStock(
	db: DatabaseState,
	divisionId: string,
	lines: DocumentLine[],
	itemMap: Map<string, Item>
): void {
	const onHand = computeOnHandMap(db.ledger, divisionId);
	for (const line of lines) {
		const available = onHand[line.itemId] ?? 0;
		if (line.qty > available) {
			const item = itemMap.get(line.itemId);
			const label = item ? `${item.name} (${item.unit})` : line.itemId;
			throw new Error(
				`Insufficient stock for ${label}: requested ${line.qty}, available ${available}.`
			);
		}
	}
}

export async function receiveStock(
	input: ReceiveStockInput,
	actor: User
): Promise<void> {
	if (!canAccess(actor.role, 'tx.receive-stock')) {
		throw new Error('You do not have permission to receive supplier stock.');
	}

	const refNumber = input.refNumber.trim();
	if (!refNumber) throw new Error('Reference number is required.');
	if (!input.date.trim()) throw new Error('Receipt date is required.');
	if (!input.lines.length) throw new Error('Add at least one item line.');

	const divisionId = Number(input.toDivisionId);
	if (!Number.isSafeInteger(divisionId) || divisionId <= 0) {
		throw new Error('The receiving warehouse has an invalid division ID.');
	}

	const items = input.lines.map((line) => {
		const itemId = Number(line.itemId);
		if (!Number.isSafeInteger(itemId) || itemId <= 0) {
			throw new Error('A selected item has an invalid item ID.');
		}
		if (!Number.isFinite(line.qty) || line.qty <= 0) {
			throw new Error('Item quantities must be greater than 0.');
		}
		return {
			item_id: itemId,
			qty: line.qty,
			notes: line.notes?.trim() ?? ''
		};
	});

	const response = await fetch(`${API_BASE_PATH}/transfers/stock-in`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			to_division_id: divisionId,
			notes: input.note.trim(),
			received_at: input.date,
			created_by: actor.name,
			ref_number: refNumber,
			items
		})
	});
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`POST /transfers/stock-in failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}
}

export async function sendTransfer(
	input: SendTransferInput,
	actor: User
): Promise<string> {
	if (!canAccess(actor.role, 'tx.send')) {
		throw new Error('You do not have permission to send transfers.');
	}

	const fromDivisionId = Number(input.fromDivisionId);
	const toDivisionId = Number(input.toDivisionId);
	if (!Number.isSafeInteger(fromDivisionId) || fromDivisionId <= 0) {
		throw new Error('The sending warehouse has an invalid division ID.');
	}
	if (!Number.isSafeInteger(toDivisionId) || toDivisionId <= 0) {
		throw new Error('The destination division has an invalid division ID.');
	}
	if (!input.lines.length) {
		throw new Error('Add at least one item line.');
	}

	const items = input.lines.map((line) => {
		const itemId = Number(line.itemId);
		if (!Number.isSafeInteger(itemId) || itemId <= 0) {
			throw new Error('A selected item has an invalid item ID.');
		}
		if (!Number.isFinite(line.qty) || line.qty <= 0) {
			throw new Error('Item quantities must be greater than 0.');
		}
		return {
			item_id: itemId,
			qty: line.qty,
			notes: line.notes?.trim() || null
		};
	});

	const refNumber = updateDb((db) => nextRefNo(db, 'TRANSFER'));
	const response = await fetch(`${API_BASE_PATH}/transfers/send`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			from_division_id: fromDivisionId,
			to_division_id: toDivisionId,
			ref_number: refNumber,
			notes: input.note.trim(),
			sent_by: actor.name,
			items
		})
	});
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`POST /transfers/send failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}

	return refNumber;
}

export async function receiveTransfer(
	documentId: string,
	actor: User
): Promise<void> {
	if (!canAccess(actor.role, 'tx.receive')) {
		throw new Error('You do not have permission to accept incoming transfers.');
	}

	const endpoint = `${API_BASE_PATH}/transfers/${encodeURIComponent(documentId)}/receive`;
	const response = await fetch(endpoint, { method: 'POST' });
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`POST ${endpoint} failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}
}

export async function cancelReceiveTransfer(
	documentId: string,
	reason: string,
	actor: User
): Promise<InventoryDocument> {
	if (!canAccess(actor.role, 'tx.cancel-receive')) {
		throw new Error('You do not have permission to cancel incoming transfers.');
	}

	const cleanReason = reason.trim();
	if (!cleanReason) {
		throw new Error('Provide a reason for rejecting this transfer.');
	}

	return updateDb((db) => {
		const doc = db.documents.find((d) => d.id === documentId);
		if (!doc || doc.type !== 'TRANSFER') {
			throw new Error('Transfer document not found.');
		}
		if (doc.status !== 'PENDING') {
			throw new Error(`Transfer ${doc.refNo} is already ${doc.status}.`);
		}
		if (!doc.fromDivisionId || !doc.toDivisionId) {
			throw new Error(`Transfer ${doc.refNo} is missing division references.`);
		}
		if (actor.role === 'staff' && actor.divisionId !== doc.toDivisionId) {
			throw new Error('You can only reject transfers addressed to your own division.');
		}

		doc.status = 'CANCELLED';
		doc.cancelReason = cleanReason;
		doc.resolvedBy = actor.name;
		doc.resolvedAt = new Date().toISOString();

		// Immediate return to Central's on-hand balance
		db.ledger.push(
			...buildLedgerRows({
				date: todayIsoDate(),
				refNo: doc.refNo,
				documentId: doc.id,
				movementType: 'SEND_CANCEL_RETURN',
				divisionId: doc.fromDivisionId,
				counterpartyDivisionId: doc.toDivisionId,
				actorName: actor.name,
				note: `Rejected: ${cleanReason}`,
				lines: doc.lines,
				direction: 1
			})
		);

		return doc;
	});
}

export async function consumeStock(
	input: ConsumeStockInput,
	actor: User
): Promise<InventoryDocument> {
	if (!canAccess(actor.role, 'tx.consume-stock')) {
		throw new Error('You do not have permission to consume stock.');
	}

	const targetDivisionId = actor.role === 'staff' ? actor.divisionId : input.divisionId;
	if (!targetDivisionId) {
		throw new Error('Select a division to consume stock from.');
	}
	if (actor.role === 'staff' && input.divisionId && input.divisionId !== actor.divisionId) {
		throw new Error('You can only consume stock from your own division.');
	}

	return updateDb((db) => {
		const division = db.divisions.find((d) => d.id === targetDivisionId && d.isActive);
		if (!division || division.isCentral) {
			throw new Error('Consume Stock is only allowed for active operational divisions.');
		}

		const { normalized, itemMap } = validateAndNormalizeLines(db, input.lines);
		assertSufficientStock(db, division.id, normalized, itemMap);

		const date = input.date?.trim() || todayIsoDate();
		const note = input.note?.trim() ?? '';
		const refNo = nextRefNo(db, 'CONSUME');

		const doc: InventoryDocument = {
			id: createId('doc'),
			refNo,
			type: 'CONSUME',
			status: 'COMPLETED',
			date,
			note,
			fromDivisionId: division.id,
			toDivisionId: null,
			lines: normalized,
			createdBy: actor.name
		};

		db.documents.push(doc);
		db.ledger.push(
			...buildLedgerRows({
				date,
				refNo,
				documentId: doc.id,
				movementType: 'CONSUME',
				divisionId: division.id,
				counterpartyDivisionId: null,
				actorName: actor.name,
				note,
				lines: normalized,
				direction: -1
			})
		);

		return doc;
	});
}

export async function getOnHandMap(divisionId: string): Promise<Record<string, number>> {
	const db = readDb();
	return computeOnHandMap(db.ledger, divisionId);
}

export async function getStockBalanceMap(
	divisionId: string
): Promise<Record<string, number>> {
	const endpoint = `stock-balance?division_id=${encodeURIComponent(divisionId)}`;
	const response = await fetch(`${API_BASE_PATH}/${endpoint}`);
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

	const onHandByItem: Record<string, number> = {};
	for (const row of payload) {
		const itemId = row.item_id;
		const onHand = row.qty_on_hand;
		if (
			(typeof itemId !== 'string' && typeof itemId !== 'number') ||
			!String(itemId).trim() ||
			!Number.isSafeInteger(Number(itemId)) ||
			Number(itemId) <= 0
		) {
			throw new Error(`GET /${endpoint} returned an invalid "item_id" field.`);
		}
		if (typeof onHand !== 'number' || !Number.isFinite(onHand) || onHand < 0) {
			throw new Error(`GET /${endpoint} returned an invalid "qty_on_hand" field.`);
		}
		onHandByItem[String(itemId)] = onHand;
	}

	return onHandByItem;
}

function requiredTransferString(
	record: Record<string, unknown>,
	field: string,
	endpoint: string
): string {
	const value = record[field];
	if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) {
		throw new Error(`GET ${endpoint} returned an invalid "${field}" field.`);
	}
	return String(value);
}

function mapReceiveStockRecord(
	record: Record<string, unknown>,
	endpoint: string
): InventoryDocument {
	const status = requiredTransferString(record, 'status', endpoint);
	if (
		status !== 'PENDING' &&
		status !== 'RECEIVED' &&
		status !== 'CANCELLED' &&
		status !== 'COMPLETED'
	) {
		throw new Error(`GET ${endpoint} returned an unsupported "status" field.`);
	}

	const rawItems = record.items;
	if (!Array.isArray(rawItems) || !rawItems.every(isApiRecord)) {
		throw new Error(`GET ${endpoint} returned an invalid "items" field.`);
	}

	const lines = rawItems.map((item) => {
		const itemId = requiredTransferString(item, 'item_id', endpoint);
		const qty = item.qty;
		if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) {
			throw new Error(`GET ${endpoint} returned an invalid item "qty" field.`);
		}
		const notes = item.notes;
		if (notes !== undefined && notes !== null && typeof notes !== 'string') {
			throw new Error(`GET ${endpoint} returned an invalid item "notes" field.`);
		}
		return { itemId, qty, ...(typeof notes === 'string' && notes ? { notes } : {}) };
	});

	const notes = record.notes;
	if (notes !== undefined && notes !== null && typeof notes !== 'string') {
		throw new Error(`GET ${endpoint} returned an invalid "notes" field.`);
	}

	return {
		id: requiredTransferString(record, 'stock_in_id', endpoint),
		refNo: requiredTransferString(record, 'ref_number', endpoint),
		type: 'RECEIVE_STOCK',
		status,
		date: requiredTransferString(record, 'received_at', endpoint),
		note: typeof notes === 'string' ? notes : '',
		fromDivisionId: null,
		toDivisionId: requiredTransferString(record, 'to_division_id', endpoint),
		lines,
		createdBy: requiredTransferString(record, 'created_by', endpoint)
	};
}

function mapTransferRecord(record: Record<string, unknown>, endpoint: string): InventoryDocument {
	const status = requiredTransferString(record, 'status', endpoint);
	if (status !== 'PENDING' && status !== 'RECEIVED' && status !== 'CANCELLED') {
		throw new Error(`GET ${endpoint} returned an unsupported "status" field.`);
	}

	const rawItems = record.items;
	if (!Array.isArray(rawItems) || !rawItems.every(isApiRecord)) {
		throw new Error(`GET ${endpoint} returned an invalid "items" field.`);
	}

	const lines = rawItems.map((item) => {
		const itemId = requiredTransferString(item, 'item_id', endpoint);
		const rawQty = item.qty_sent ?? item.qty;
		const qty = typeof rawQty === 'number'
			? rawQty
			: typeof rawQty === 'string' && rawQty.trim()
				? Number(rawQty)
				: Number.NaN;
		if (!Number.isFinite(qty) || qty <= 0) {
			throw new Error(`GET ${endpoint} returned an invalid item "qty_sent" field.`);
		}
		const notes = item.notes;
		if (notes !== undefined && notes !== null && typeof notes !== 'string') {
			throw new Error(`GET ${endpoint} returned an invalid item "notes" field.`);
		}
		return { itemId, qty, ...(typeof notes === 'string' && notes ? { notes } : {}) };
	});

	const resolvedBy = record.resolved_by;
	const resolvedAt = record.resolved_at;
	if (resolvedBy !== undefined && resolvedBy !== null && typeof resolvedBy !== 'string') {
		throw new Error(`GET ${endpoint} returned an invalid "resolved_by" field.`);
	}
	if (resolvedAt !== undefined && resolvedAt !== null && typeof resolvedAt !== 'string') {
		throw new Error(`GET ${endpoint} returned an invalid "resolved_at" field.`);
	}

	const notes = record.notes;
	if (notes !== undefined && notes !== null && typeof notes !== 'string') {
		throw new Error(`GET ${endpoint} returned an invalid "notes" field.`);
	}

	const fromDivisionId =
		record.from_division_id === null || record.from_division_id === undefined
			? null
			: requiredTransferString(record, 'from_division_id', endpoint);
	const sentAt =
		typeof record.sent_at === 'string'
			? record.sent_at
			: typeof record.sent_at === 'number'
				? String(record.sent_at)
				: '';

	return {
		id: requiredTransferString(record, 'transfer_id', endpoint),
		refNo: requiredTransferString(record, 'ref_number', endpoint),
		type: 'TRANSFER',
		status,
		date: sentAt,
		note: typeof notes === 'string' ? notes : '',
		fromDivisionId,
		toDivisionId: requiredTransferString(record, 'to_division_id', endpoint),
		lines,
		createdBy: requiredTransferString(record, 'created_by', endpoint),
		...(typeof resolvedBy === 'string' ? { resolvedBy } : {}),
		...(typeof resolvedAt === 'string' ? { resolvedAt } : {})
	};
}

export async function getPendingTransfers(actor: User): Promise<InventoryDocument[]> {
	const params = new URLSearchParams({ status: 'PENDING' });
	if (actor.role === 'staff') {
		if (!actor.divisionId) {
			throw new Error('Your account does not have a division assigned.');
		}
		params.set('to_division_id', actor.divisionId);
	}

	const endpoint = `${API_BASE_PATH}/qtransfers?${params.toString()}`;
	const response = await fetch(endpoint);
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`GET ${endpoint} failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}

	const payload: unknown = await response.json();
	if (!Array.isArray(payload) || !payload.every(isApiRecord)) {
		throw new Error(`GET ${endpoint} must return an array of objects.`);
	}

	return payload
		.map((record) => mapTransferRecord(record, endpoint))
		.sort((a, b) => b.date.localeCompare(a.date));
}

export async function getPendingReceiveCount(actor: User): Promise<number> {
	if (!canAccess(actor.role, 'tx.receive')) return 0;
	const pending = await getPendingTransfers(actor);
	return pending.length;
}

export async function getReceiveStockDocuments(): Promise<InventoryDocument[]> {
	const endpoint = '/transfers/stock-in?limit=5';
	const response = await fetch(`${API_BASE_PATH}${endpoint}`);
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			`GET ${endpoint} failed (${response.status} ${response.statusText})${details ? `: ${details}` : ''}.`
		);
	}

	const payload: unknown = await response.json();
	if (!Array.isArray(payload) || !payload.every(isApiRecord)) {
		throw new Error(`GET ${endpoint} must return an array of objects.`);
	}

	return payload
		.map((record) => mapReceiveStockRecord(record, endpoint))
		.sort((a, b) => b.date.localeCompare(a.date));
}

export async function getDocuments(): Promise<InventoryDocument[]> {
	const db = readDb();
	return [...db.documents].sort((a, b) => b.date.localeCompare(a.date));
}