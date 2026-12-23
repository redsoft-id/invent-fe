export type Role = 'admin' | 'central' | 'staff';

export type DocumentType =
	| 'RECEIVE_STOCK' // Incoming external/supplier stock into Central
	| 'TRANSFER'      // Central -> Division (Pending -> Received | Cancelled)
	| 'CONSUME';      // Internal division usage

export type DocumentStatus = 'PENDING' | 'RECEIVED' | 'CANCELLED' | 'COMPLETED';

export type LedgerMovementType =
	| 'RECEIVE_STOCK'
	| 'SEND_OUT'
	| 'SEND_CANCEL_RETURN'
	| 'RECEIVE_IN'
	| 'CONSUME';

export interface Division {
	id: string;
	code: string;
	name: string;
	isCentral: boolean;
	isActive: boolean;
}

export interface User {
	id: string;
	name: string;
	email: string;
	role: Role;
	divisionId: string | null; // null only for admin
	isActive: boolean;
}

export interface Item {
	id: string;
	sku: string;
	name: string;
	unit: string; // pcs, box, kg, etc.
	isActive: boolean;
}

export interface DocumentLine {
	itemId: string;
	qty: number; // Always > 0
	notes?: string;
}

export interface SendTransferInput {
	fromDivisionId: string;
	toDivisionId: string;
	date: string;
	note: string;
	lines: DocumentLine[];
}

export interface InventoryDocument {
	id: string;
	refNo: string; // Auto-generated: RCV-001, SND-001, CON-001
	type: DocumentType;
	status: DocumentStatus;
	date: string; // ISO date string
	note: string;
	fromDivisionId: string | null; // null for external supplier RECEIVE_STOCK
	toDivisionId: string | null;   // null for CONSUME
	lines: DocumentLine[];
	createdBy: string;
	resolvedBy?: string;
	resolvedAt?: string;
	cancelReason?: string;
}

export interface StockBalanceRow {
	divisionId: string;
	itemId: string;
	onHand: number;
	inTransitIn: number;  // Incoming to this division (awaiting Receive)
	inTransitOut: number; // Sent from Central (awaiting Division decision)
}

export interface LedgerEntry {
	id: string;
	date: string;
	refNo: string;
	documentId: string;
	movementType: LedgerMovementType;
	divisionId: string;
	counterpartyDivisionId: string | null;
	itemId: string;
	qtyChange: number; // Positive for IN / return, negative for OUT / consume
	actorName: string;
	note: string;
}