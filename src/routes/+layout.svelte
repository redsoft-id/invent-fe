<script lang="ts">
	import '../app.css';
	import type { Snippet } from 'svelte';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast, type ToastKind } from '#lib/state/toast.svelte.ts';

	let { children }: { children: Snippet } = $props();

	$effect(() => {
		void session.hydrate();
	});

	const alertClass: Record<ToastKind, string> = {
		success: 'alert-success',
		error: 'alert-error',
		info: 'alert-info',
		warning: 'alert-warning'
	};
</script>

{@render children()}

{#if toast.items.length > 0}
	<div class="toast toast-end toast-bottom z-50">
		{#each toast.items as item (item.id)}
			<div class={`alert ${alertClass[item.kind]} shadow-md`} role="status">
				<span class="text-sm font-medium">{item.message}</span>
				<button
					type="button"
					class="btn btn-ghost btn-xs btn-circle"
					aria-label="Dismiss notification"
					onclick={() => toast.dismiss(item.id)}
				>
					✕
				</button>
			</div>
		{/each}
	</div>
{/if}
