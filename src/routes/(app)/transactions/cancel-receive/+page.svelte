<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import DocumentCard from '#lib/components/inventory/DocumentCard.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import {
		cancelReceiveTransfer,
		getDocuments,
		getPendingTransfers
	} from '#lib/services/inventory.service.ts';
	import { getDivisions, getItemSummaries } from '#lib/services/master.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, InventoryDocument, Item } from '#lib/types/models.ts';

	const allowed = $derived(
		session.user ? canAccess(session.user.role, 'tx.cancel-receive') : false
	);

	let pendingDocs = $state<InventoryDocument[]>([]);
	let allDocs = $state<InventoryDocument[]>([]);
	let divisions = $state<Division[]>([]);
	let items = $state<Item[]>([]);
	let loading = $state(true);
	let divisionFilter = $state('all');

	// Reject modal state (mandatory reason)
	let rejectDialog: HTMLDialogElement | undefined = $state();
	let targetDoc = $state<InventoryDocument | null>(null);
	let cancelReason = $state('');
	let reasonError = $state('');
	let submitting = $state(false);

	let requestSeq = 0;

	async function loadData(): Promise<void> {
		const user = session.user;
		if (!user) return;

		const seq = ++requestSeq;
		loading = true;
		try {
			const [pending, docs, divData, itemData] = await Promise.all([
				getPendingTransfers(user),
				getDocuments(),
				getDivisions(),
				getItemSummaries()
			]);
			if (seq === requestSeq) {
				pendingDocs = pending;
				allDocs = docs;
				divisions = divData;
				items = itemData;
			}
		} catch (err) {
			if (seq === requestSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load pending transfers.');
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed && session.user) {
			void loadData();
		} else {
			loading = false;
		}
	});

	const operationalDivisions = $derived(divisions.filter((d) => !d.isCentral));

	const visiblePending = $derived.by(() => {
		if (session.user?.role !== 'admin' || divisionFilter === 'all') return pendingDocs;
		return pendingDocs.filter((doc) => doc.toDivisionId === divisionFilter);
	});

	const recentlyCancelled = $derived.by(() => {
		const user = session.user;
		if (!user) return [];
		return allDocs
			.filter((doc) => {
				if (doc.type !== 'TRANSFER' || doc.status !== 'CANCELLED') return false;
				if (user.role === 'staff') return doc.toDivisionId === user.divisionId;
				if (divisionFilter !== 'all') return doc.toDivisionId === divisionFilter;
				return true;
			})
			.sort((a, b) => (b.resolvedAt ?? b.date).localeCompare(a.resolvedAt ?? a.date))
			.slice(0, 5);
	});

	function openRejectModal(doc: InventoryDocument): void {
		targetDoc = doc;
		cancelReason = '';
		reasonError = '';
		rejectDialog?.showModal();
	}

	async function handleRejectSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user || !targetDoc) return;

		if (!cancelReason.trim()) {
			reasonError = 'Enter a short reason before rejecting this shipment.';
			return;
		}

		reasonError = '';
		submitting = true;
		try {
			const updated = await cancelReceiveTransfer(targetDoc.id, cancelReason, session.user);
			rejectDialog?.close();
			toast.info(`Rejected ${updated.refNo}. Stock returned to Central Warehouse.`);
			session.notifyDataChanged();
		} catch (err) {
			reasonError = err instanceof Error ? err.message : 'Unable to reject transfer.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Cancel Receive — StockFlow</title>
</svelte:head>

<PageHeader
	title="Cancel Receive"
	subtitle="Reject pending incoming shipments and return all items directly back to Central Warehouse."
>
	{#snippet actions()}
		{#if allowed}
			<a href="/transactions/receive" class="btn btn-outline btn-sm border-base-300 bg-base-100">
				← Back to Receive
			</a>
		{/if}
	{/snippet}
</PageHeader>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">Only Division Staff and Admin can reject incoming transfers.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else if loading}
	<div class="flex items-center justify-center py-16">
		<span class="loading loading-spinner loading-md text-primary"></span>
	</div>
{:else}
	{#if session.user?.role === 'admin'}
		<div class="mb-4 flex items-center gap-2">
			<label for="cancel-div-filter" class="text-xs font-medium text-base-content/65">
				Division:
			</label>
			<select id="cancel-div-filter" class="select select-sm w-52" bind:value={divisionFilter}>
				<option value="all">All divisions</option>
				{#each operationalDivisions as div (div.id)}
					<option value={div.id}>{div.name} ({div.code})</option>
				{/each}
			</select>
		</div>
	{/if}

	<!-- Rejectable Pending Queue -->
	<section class="mb-8 space-y-3">
		<h2 class="text-base font-semibold text-base-content">
			Pending Shipments Available to Reject ({visiblePending.length})
		</h2>

		{#if visiblePending.length === 0}
			<div class="rounded-xl border border-base-300 bg-base-100 px-6 py-12 text-center text-sm text-base-content/60">
				No pending transfers to reject. Only In-Transit shipments can be cancelled.
			</div>
		{:else}
			<div class="grid gap-4 lg:grid-cols-2">
				{#each visiblePending as doc (doc.id)}
					<DocumentCard {doc} {divisions} {items}>
						{#snippet actions()}
							<button
								type="button"
								class="btn btn-error btn-outline btn-sm"
								onclick={() => openRejectModal(doc)}
							>
								Reject Transfer
							</button>
						{/snippet}
					</DocumentCard>
				{/each}
			</div>
		{/if}
	</section>

	<!-- Recently Cancelled -->
	<section class="space-y-3">
		<h2 class="text-base font-semibold text-base-content">Recently Cancelled</h2>
		{#if recentlyCancelled.length === 0}
			<p class="rounded-xl border border-base-300 bg-base-100 px-6 py-8 text-center text-sm text-base-content/55">
				No rejected transfers recorded yet.
			</p>
		{:else}
			<div class="grid gap-4 lg:grid-cols-2">
				{#each recentlyCancelled as doc (doc.id)}
					<DocumentCard {doc} {divisions} {items} />
				{/each}
			</div>
		{/if}
	</section>

	<!-- Rejection Reason Modal -->
	<dialog bind:this={rejectDialog} class="modal">
		<div class="modal-box max-w-md">
			<h3 class="text-lg font-bold text-base-content">
				Reject {targetDoc?.refNo ?? 'transfer'}?
			</h3>
			<p class="mt-1.5 text-sm text-base-content/75">
				All {targetDoc?.lines.length ?? 0} item line{targetDoc?.lines.length === 1 ? '' : 's'} will
				be returned straight back to Central Warehouse's on-hand balance with a
				<span class="badge badge-error badge-soft badge-xs">Cancel Return</span> ledger entry.
			</p>

			{#if reasonError}
				<div class="alert alert-error mt-4 py-2 text-sm" role="alert">
					<span>{reasonError}</span>
				</div>
			{/if}

			<form class="mt-4 space-y-3" onsubmit={handleRejectSubmit}>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Reason for rejection (required)</legend>
					<textarea
						class="textarea w-full"
						rows="3"
						placeholder="e.g. Wrong items packed, damaged box, duplicate dispatch..."
						bind:value={cancelReason}
						required
						disabled={submitting}
					></textarea>
				</fieldset>

				<div class="modal-action">
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						disabled={submitting}
						onclick={() => rejectDialog?.close()}
					>
						Keep Pending
					</button>
					<button type="submit" class="btn btn-error btn-sm" disabled={submitting}>
						{#if submitting}
							<span class="loading loading-spinner loading-xs"></span>
						{/if}
						Confirm Reject
					</button>
				</div>
			</form>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button disabled={submitting}>close</button>
		</form>
	</dialog>
{/if}