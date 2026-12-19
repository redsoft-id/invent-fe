<script lang="ts">
	let {
		open = $bindable(false),
		title = 'Confirm action',
		message = 'Are you sure you want to continue?',
		confirmLabel = 'Confirm',
		cancelLabel = 'Cancel',
		variant = 'primary',
		onConfirm
	}: {
		open: boolean;
		title?: string;
		message?: string;
		confirmLabel?: string;
		cancelLabel?: string;
		variant?: 'primary' | 'warning' | 'error';
		onConfirm: () => void | Promise<void>;
	} = $props();

	let dialogEl: HTMLDialogElement | undefined = $state();
	let busy = $state(false);

	$effect(() => {
		if (!dialogEl) return;
		if (open && !dialogEl.open) {
			dialogEl.showModal();
		} else if (!open && dialogEl.open) {
			dialogEl.close();
		}
	});

	const btnClass: Record<'primary' | 'warning' | 'error', string> = {
		primary: 'btn-primary',
		warning: 'btn-warning',
		error: 'btn-error'
	};

	async function handleConfirm(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await onConfirm();
			open = false;
		} finally {
			busy = false;
		}
	}

	function handleClose(): void {
		open = false;
	}
</script>

<dialog bind:this={dialogEl} class="modal" onclose={handleClose}>
	<div class="modal-box max-w-md">
		<h3 class="text-lg font-bold text-base-content">{title}</h3>
		<p class="mt-2 text-sm leading-relaxed text-base-content/75">{message}</p>

		<div class="modal-action">
			<button
				type="button"
				class="btn btn-ghost btn-sm"
				disabled={busy}
				onclick={() => (open = false)}
			>
				{cancelLabel}
			</button>
			<button
				type="button"
				class={`btn btn-sm ${btnClass[variant]}`}
				disabled={busy}
				onclick={handleConfirm}
			>
				{#if busy}
					<span class="loading loading-spinner loading-xs"></span>
				{/if}
				{confirmLabel}
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button disabled={busy}>close</button>
	</form>
</dialog>