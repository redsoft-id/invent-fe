import { canAccess } from '#lib/auth/permissions.ts';
import type {
	ConsumeStockInput,
	DatabaseState,
	Division,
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

function getCentralDivision(db: DatabaseState): Division {
	const central = db.divisions.find((d) => d.isCentral && d.isActive);
	if (!central) {
		throw new Error('No active Central Warehouse division is configured.');
	}
	return central;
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
): Promise<InventoryDocument> {
	if (!canAccess(actor.role, 'tx.send')) {
		throw new Error('You do not have permission to send transfers.');
	}

	return updateDb((db) => {
		const central = getCentralDivision(db);
		const target = db.divisions.find((d) => d.id === input.toDivisionId && d.isActive);
		if (!target || target.isCentral) {
			throw new Error('Select an active operational division as the destination.');
		}

		const { normalized, itemMap } = validateAndNormalizeLines(db, input.lines);
		assertSufficientStock(db, central.id, normalized, itemMap);

		const date = input.date?.trim() || todayIsoDate();
		const note = input.note?.trim() ?? '';
		const refNo = nextRefNo(db, 'TRANSFER');

		const doc: InventoryDocument = {
			id: createId('doc'),
			refNo,
			type: 'TRANSFER',
			status: 'PENDING',
			date,
			note,
			fromDivisionId: central.id,
			toDivisionId: target.id,
			lines: normalized,
			createdBy: actor.name
		};

		db.documents.push(doc);
		db.ledger.push(
			...buildLedgerRows({
				date,
				refNo,
				documentId: doc.id,
				movementType: 'SEND_OUT',
				divisionId: central.id,
				counterpartyDivisionId: target.id,
				actorName: actor.name,
				note,
				lines: normalized,
				direction: -1
			})
		);

		return doc;
	});
}

export async function receiveTransfer(
	documentId: string,
	actor: User
): Promise<InventoryDocument> {
	if (!canAccess(actor.role, 'tx.receive')) {
		throw new Error('You do not have permission to accept incoming transfers.');
	}

	return updateDb((db) => {
		const doc = db.documents.find((d) => d.id === documentId);
		if (!doc || doc.type !== 'TRANSFER') {
			throw new Error('Transfer document not found.');
		}
		if (doc.status !== 'PENDING') {
			throw new Error(`Transfer ${doc.refNo} is already ${doc.status}.`);
		}
		if (!doc.toDivisionId) {
			throw new Error(`Transfer ${doc.refNo} has no destination division.`);
		}
		if (actor.role === 'staff' && actor.divisionId !== doc.toDivisionId) {
			throw new Error('You can only receive transfers addressed to your own division.');
		}

		doc.status = 'RECEIVED';
		doc.resolvedBy = actor.name;
		doc.resolvedAt = new Date().toISOString();

		db.ledger.push(
			...buildLedgerRows({
				date: todayIsoDate(),
				refNo: doc.refNo,
				documentId: doc.id,
				movementType: 'RECEIVE_IN',
				divisionId: doc.toDivisionId,
				counterpartyDivisionId: doc.fromDivisionId,
				actorName: actor.name,
				note: doc.note,
				lines: doc.lines,
				direction: 1
			})
		);

		return doc;
	});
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

export async function getPendingTransfers(actor: User): Promise<InventoryDocument[]> {
	const db = readDb();
	return db.documents
		.filter((doc) => {
			if (doc.type !== 'TRANSFER' || doc.status !== 'PENDING') return false;
			if (actor.role === 'staff') return doc.toDivisionId === actor.divisionId;
			return true;
		})
		.sort((a, b) => b.date.localeCompare(a.date));
}

export async function getPendingReceiveCount(actor: User): Promise<number> {
	if (!canAccess(actor.role, 'tx.receive')) return 0;
	const pending = await getPendingTransfers(actor);
	return pending.length;
}

export async function getDocuments(): Promise<InventoryDocument[]> {
	const db = readDb();
	return [...db.documents].sort((a, b) => b.date.localeCompare(a.date));
}