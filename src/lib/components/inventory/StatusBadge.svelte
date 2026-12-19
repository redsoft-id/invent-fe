<script lang="ts">
	import type { DocumentStatus, LedgerMovementType } from '#lib/types/models.ts';

	let {
		status,
		movement
	}: {
		status?: DocumentStatus;
		movement?: LedgerMovementType;
	} = $props();

	const STATUS_META: Record<DocumentStatus, { label: string; cls: string }> = {
		PENDING: { label: 'In-Transit', cls: 'badge-warning badge-soft' },
		RECEIVED: { label: 'Received', cls: 'badge-success badge-soft' },
		COMPLETED: { label: 'Completed', cls: 'badge-success badge-soft' },
		CANCELLED: { label: 'Cancelled', cls: 'badge-error badge-soft' }
	};

	const MOVEMENT_META: Record<LedgerMovementType, { label: string; cls: string }> = {
		RECEIVE_STOCK: { label: 'Receive Stock', cls: 'badge-info badge-soft' },
		SEND_OUT: { label: 'Send Out', cls: 'badge-warning badge-soft' },
		SEND_CANCEL_RETURN: { label: 'Cancel Return', cls: 'badge-error badge-soft' },
		RECEIVE_IN: { label: 'Receive In', cls: 'badge-success badge-soft' },
		CONSUME: { label: 'Consumed', cls: 'badge-neutral badge-soft' }
	};

	const meta = $derived(
		status ? STATUS_META[status] : movement ? MOVEMENT_META[movement] : null
	);
</script>

{#if meta}
	<span class={`badge badge-sm font-medium whitespace-nowrap ${meta.cls}`}>
		{meta.label}
	</span>
{/if}