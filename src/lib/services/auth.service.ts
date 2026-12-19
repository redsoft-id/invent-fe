import { readDb } from '#lib/services/storage.ts';
import type { Role, User } from '#lib/types/models.ts';

const SESSION_USER_KEY = 'stockflow_session_user_id';

export async function getSessionUser(): Promise<User | null> {
	if (typeof localStorage === 'undefined') return null;

	const savedUserId = localStorage.getItem(SESSION_USER_KEY);
	if (!savedUserId) return null;

	const db = readDb();
	const found = db.users.find((u) => u.id === savedUserId && u.isActive) ?? null;
	if (!found) {
		localStorage.removeItem(SESSION_USER_KEY);
	}
	return found ? { ...found } : null;
}

export async function loginByEmail(email: string): Promise<User> {
	const normalized = email.trim().toLowerCase();
	if (!normalized) {
		throw new Error('Enter your email address.');
	}

	const db = readDb();
	const found = db.users.find((u) => u.email.toLowerCase() === normalized);
	if (!found) {
		throw new Error('No account found with that email.');
	}
	if (!found.isActive) {
		throw new Error('This account is inactive. Contact an Admin.');
	}

	if (typeof localStorage !== 'undefined') {
		localStorage.setItem(SESSION_USER_KEY, found.id);
	}
	return { ...found };
}

export async function loginAsDemoRole(role: Role): Promise<User> {
	const db = readDb();
	const found =
		role === 'staff'
			? (db.users.find((u) => u.id === 'usr-ops' && u.isActive) ??
				db.users.find((u) => u.role === 'staff' && u.isActive))
			: db.users.find((u) => u.role === role && u.isActive);

	if (!found) {
		throw new Error(`No active demo user found for role "${role}".`);
	}

	if (typeof localStorage !== 'undefined') {
		localStorage.setItem(SESSION_USER_KEY, found.id);
	}
	return { ...found };
}

export async function logout(): Promise<void> {
	if (typeof localStorage !== 'undefined') {
		localStorage.removeItem(SESSION_USER_KEY);
	}
}