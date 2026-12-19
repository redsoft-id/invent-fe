import type { Role, User } from '#lib/types/models.ts';
import { getPendingReceiveCount } from '#lib/services/inventory.service.ts';
import { readDb, resetDemoData } from '#lib/services/storage.ts';

const SESSION_USER_KEY = 'stockflow_session_user_id';

class SessionStore {
	user = $state<User | null>(null);
	pendingReceiveCount = $state(0);
	dataVersion = $state(0);
	#hydrated = false;

	hydrate(): User | null {
		if (typeof localStorage === 'undefined') return null;

		if (!this.#hydrated) {
			this.#hydrated = true;
			const savedUserId = localStorage.getItem(SESSION_USER_KEY);
			if (savedUserId) {
				const db = readDb();
				const found = db.users.find((u) => u.id === savedUserId && u.isActive) ?? null;
				this.user = found;
				if (!found) {
					localStorage.removeItem(SESSION_USER_KEY);
				}
			}
			void this.refreshPendingCount();
		}

		return this.user;
	}

	/** Mock login (can be delegated to auth.service.ts later). */
	loginByEmail(email: string): User {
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

		this.#setSession(found);
		return found;
	}

	/** Quick one-click demo login for /, favoring Operations Staff so Receive (1) lights up. */
	loginAsRole(role: Role): User {
		const db = readDb();
		let found: User | undefined;

		if (role === 'staff') {
			found =
				db.users.find((u) => u.id === 'usr-ops' && u.isActive) ??
				db.users.find((u) => u.role === 'staff' && u.isActive);
		} else {
			found = db.users.find((u) => u.role === role && u.isActive);
		}

		if (!found) {
			throw new Error(`No active demo user found for role "${role}".`);
		}

		this.#setSession(found);
		return found;
	}

	logout(): void {
		this.user = null;
		this.pendingReceiveCount = 0;
		if (typeof localStorage !== 'undefined') {
			localStorage.removeItem(SESSION_USER_KEY);
		}
	}

	async refreshPendingCount(): Promise<void> {
		const current = this.user;
		if (!current) {
			this.pendingReceiveCount = 0;
			return;
		}
		const count = await getPendingReceiveCount(current);
		// Guard against stale async updates if the user logged out or switched roles mid-call
		if (this.user?.id === current.id) {
			this.pendingReceiveCount = count;
		}
	}

	/** Call after any write to localStorage so $derived views re-read fresh data. */
	notifyDataChanged(): void {
		this.dataVersion += 1;
		void this.refreshPendingCount();
	}

	resetDemo(): void {
		const fresh = resetDemoData();
		if (this.user) {
			const stillExists =
				fresh.users.find((u) => u.id === this.user?.id && u.isActive) ?? null;
			this.user = stillExists;
			if (!stillExists && typeof localStorage !== 'undefined') {
				localStorage.removeItem(SESSION_USER_KEY);
			}
		}
		this.notifyDataChanged();
	}

	#setSession(user: User): void {
		this.user = user;
		this.#hydrated = true;
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem(SESSION_USER_KEY, user.id);
		}
		void this.refreshPendingCount();
	}
}

export const session = new SessionStore();