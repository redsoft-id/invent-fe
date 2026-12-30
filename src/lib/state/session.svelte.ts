import {
	getSessionUser,
	loginAsDemoRole,
	loginByEmail as authLoginByEmail,
	logout as authLogout
} from '#lib/services/auth.service.ts';
import { getPendingReceiveCount } from '#lib/services/inventory.service.ts';
import { resetDemoData } from '#lib/services/storage.ts';
import type { Role, User } from '#lib/types/models.ts';

class SessionStore {
	user = $state<User | null>(null);
	pendingReceiveCount = $state(0);
	dataVersion = $state(0);
	hydrated = $state(false);

	#hydratePromise: Promise<User | null> | null = null;
	#sessionSeq = 0;

	async hydrate(): Promise<User | null> {
		if (typeof localStorage === 'undefined') return null;
		if (this.hydrated) return this.user;
		if (this.#hydratePromise) return this.#hydratePromise;

		const seq = this.#sessionSeq;
		this.#hydratePromise = (async () => {
			try {
				const found = await getSessionUser();
				if (seq === this.#sessionSeq) {
					this.user = found;
				}
				return this.user;
			} finally {
				this.hydrated = true;
				this.#hydratePromise = null;
				if (seq === this.#sessionSeq) {
					await this.refreshPendingCount();
				}
			}
		})();

		return this.#hydratePromise;
	}

	async loginByEmail(email: string, password: string): Promise<User> {
		const user = await authLoginByEmail(email, password);
		this.#setSession(user);
		return user;
	}

	async loginAsRole(role: Role): Promise<User> {
		const user = await loginAsDemoRole(role);
		this.#setSession(user);
		return user;
	}

	async logout(): Promise<void> {
		this.#sessionSeq += 1;
		this.user = null;
		this.pendingReceiveCount = 0;
		this.hydrated = true;
		await authLogout();
	}

	async refreshPendingCount(): Promise<void> {
		const current = this.user;
		if (!current) {
			this.pendingReceiveCount = 0;
			return;
		}

		const seq = this.#sessionSeq;
		const count = await getPendingReceiveCount(current);

		// Ignore stale async results if the user logged out or switched roles mid-call
		if (seq === this.#sessionSeq && this.user?.id === current.id) {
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
			if (!stillExists) {
				this.#sessionSeq += 1;
				void authLogout();
			}
		}
		this.notifyDataChanged();
	}

	#setSession(user: User): void {
		this.#sessionSeq += 1;
		this.user = user;
		this.hydrated = true;
		void this.refreshPendingCount();
	}
}

export const session = new SessionStore();