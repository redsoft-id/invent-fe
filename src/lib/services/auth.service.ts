import { readDb } from '#lib/services/storage.ts';
import type { Role, User } from '#lib/types/models.ts';

const SESSION_USER_KEY = 'stockflow_session_user_id';
const SESSION_ROLE_KEY = 'stockflow_session_role';
const SESSION_DIVISION_ID_KEY = 'stockflow_session_division_id';
const LOGIN_SESSION_KEY = 'stockflow_login_session';

const DEMO_PASSWORD = '123456';

interface LoginSession {
	userId: string;
	role: Role;
	divisionId: string | null;
	email: string;
	name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredId(value: unknown, field: string): string {
	if (
		(typeof value !== 'string' && typeof value !== 'number') ||
		(typeof value === 'string' && !value.trim()) ||
		(typeof value === 'number' && !Number.isFinite(value))
	) {
		throw new Error(`GET /users returned an invalid "${field}" field.`);
	}
	return String(value);
}

function requiredRole(value: unknown): Role {
	if (value === 'admin' || value === 'central' || value === 'staff') return value;
	throw new Error('GET /users returned an unsupported "role" field.');
}

function saveLoginSession(user: User, persistedDivisionId: string | null = user.divisionId): void {
	if (typeof localStorage === 'undefined') return;

	const loginSession: LoginSession = {
		userId: user.id,
		role: user.role,
		divisionId: persistedDivisionId,
		email: user.email,
		name: user.name
	};

	localStorage.setItem(SESSION_USER_KEY, user.id);
	localStorage.setItem(SESSION_ROLE_KEY, user.role);
	localStorage.setItem(SESSION_DIVISION_ID_KEY, persistedDivisionId ?? '');
	localStorage.setItem(LOGIN_SESSION_KEY, JSON.stringify(loginSession));
}

async function getApiUsers(): Promise<Record<string, unknown>[]> {
	const response = await fetch('/api/users');
	if (!response.ok) {
		const details = (await response.text()).trim();
		throw new Error(
			details
				? `Unable to load users (${response.status}): ${details}`
				: `Unable to load users (${response.status} ${response.statusText}).`
		);
	}

	const payload: unknown = await response.json();
	if (!Array.isArray(payload) || !payload.every(isRecord)) {
		throw new Error('GET /users must return an array of objects.');
	}
	return payload as Record<string, unknown>[];
}

export async function getSessionUser(): Promise<User | null> {
	if (typeof localStorage === 'undefined') return null;

	const savedUserId = localStorage.getItem(SESSION_USER_KEY);
	if (!savedUserId) return null;

	try {
		const records = await getApiUsers();
		const found = records.find((record) => requiredId(record.user_id, 'user_id') === savedUserId);
		if (!found) {
			await logout();
			return null;
		}

		const isActive = found.is_active;
		if (isActive !== true) {
			await logout();
			return null;
		}

		const email = found.email;
		if (typeof email !== 'string' || !email.trim()) {
			await logout();
			return null;
		}

		const divisionId = requiredId(found.division_id, 'division_id');
		const role = requiredRole(found.role);
		const fullName = found.full_name;
		if (typeof fullName !== 'string' || !fullName.trim()) {
			await logout();
			return null;
		}

		const user: User = {
			id: savedUserId,
			name: fullName,
			email: email.trim(),
			role,
			divisionId: role === 'admin' ? null : divisionId,
			isActive: true
		};
		saveLoginSession(user, divisionId);
		return user;
	} catch (err) {
		const rawSession = localStorage.getItem(LOGIN_SESSION_KEY);
		if (!rawSession) return null;

		try {
			const stored = JSON.parse(rawSession) as Partial<LoginSession>;
			if (
				stored.userId !== savedUserId ||
				(stored.role !== 'admin' && stored.role !== 'central' && stored.role !== 'staff')
			) {
				await logout();
				return null;
			}
			return {
				id: stored.userId,
				name: typeof stored.name === 'string' ? stored.name : '',
				email: typeof stored.email === 'string' ? stored.email : '',
				role: stored.role,
				divisionId:
					typeof stored.divisionId === 'string' && stored.divisionId
						? stored.divisionId
						: null,
				isActive: true
			};
		} catch {
			await logout();
			return null;
		}
	}
}

export async function loginByEmail(email: string, password: string): Promise<User> {
	const normalized = email.trim().toLowerCase();
	if (!normalized) {
		throw new Error('Enter your email address.');
	}
	if (password !== DEMO_PASSWORD) {
		throw new Error('Invalid password.');
	}

	const records = await getApiUsers();
	const found = records.find((record) => {
		const apiEmail = record.email;
		return typeof apiEmail === 'string' && apiEmail.trim().toLowerCase() === normalized;
	});
	if (!found) {
		throw new Error('No account found with that email.');
	}
	if (found.is_active !== true) {
		throw new Error('This account is inactive. Contact an Admin.');
	}

	const fullName = found.full_name;
	if (typeof fullName !== 'string' || !fullName.trim()) {
		throw new Error('The account is missing a full name.');
	}
	const role = requiredRole(found.role);
	const divisionId = requiredId(found.division_id, 'division_id');
	const user: User = {
		id: requiredId(found.user_id, 'user_id'),
		name: fullName,
		email: normalized,
		role,
		divisionId: role === 'admin' ? null : divisionId,
		isActive: true
	};
	saveLoginSession(user, divisionId);
	return { ...user };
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

	saveLoginSession(found);
	return { ...found };
}

export async function logout(): Promise<void> {
	if (typeof localStorage !== 'undefined') {
		localStorage.removeItem(SESSION_USER_KEY);
		localStorage.removeItem(SESSION_ROLE_KEY);
		localStorage.removeItem(SESSION_DIVISION_ID_KEY);
		localStorage.removeItem(LOGIN_SESSION_KEY);
	}
}