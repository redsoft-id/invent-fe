export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
	id: number;
	message: string;
	kind: ToastKind;
}

class ToastStore {
	items = $state<ToastItem[]>([]);
	#nextId = 1;

	show(message: string, kind: ToastKind = 'info', durationMs = 3500): void {
		const id = this.#nextId++;
		this.items.push({ id, message, kind });

		if (durationMs > 0) {
			setTimeout(() => this.dismiss(id), durationMs);
		}
	}

	success(message: string): void {
		this.show(message, 'success');
	}

	error(message: string): void {
		this.show(message, 'error', 4500);
	}

	info(message: string): void {
		this.show(message, 'info');
	}

	warning(message: string): void {
		this.show(message, 'warning');
	}

	dismiss(id: number): void {
		this.items = this.items.filter((item) => item.id !== id);
	}
}

export const toast = new ToastStore();