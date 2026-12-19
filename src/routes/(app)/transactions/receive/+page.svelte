<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import DocumentCard from '#lib/components/inventory/DocumentCard.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import ConfirmModal from '#lib/components/ui/ConfirmModal.svelte';
	import {
		getDocuments,
		getPendingTransfers,
		receiveTransfer
	} from '#lib/services/inventory.service.ts';
	import { getDivisions, getItemSummaries } from '#lib/services/master.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, InventoryDocument, Item } from '#lib/types/models.ts';

	const allowed = $derived(session.user ? canAccess(session.user.role, 'tx.receive') : false);

	let pendingDocs = $state<InventoryDocument[]>([]);
	let allDocs = $state<InventoryDocument[]>([]);
	let divisions = $state<Division[]>([]);
	let items = $state<Item[]>([]);
	let loading = $state(true);
	let divisionFilter = $state('all');

	let confirmOpen = $state(false);
	let selectedDoc = $state<InventoryDocument | null>(null);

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
				toast.error(err instanceof Error ? err.message : 'Failed to load incoming transfers.');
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

	const divisionMap = $derived(new Map(divisions.map((d) => [d.id, d])));
	const operationalDivisions = $derived(divisions.filter((d) => !d.isCentral));

	const visiblePending = $derived.by(() => {
		if (session.user?.role !== 'admin' || divisionFilter === 'all') return pendingDocs;
		return pendingDocs.filter((doc) => doc.toDivisionId === divisionFilter);
	});

	const recentlyReceived = $derived.by(() => {
		const user = session.user;
		if (!user) return [];
		return allDocs
			.filter((doc) => {
				if (doc.type !== 'TRANSFER' || doc.status !== 'RECEIVED') return false;
				if (user.role === 'staff') return doc.toDivisionId === user.divisionId;
				if (divisionFilter !== 'all') return doc.toDivisionId === divisionFilter;
				return true;
			})
			.sort((a, b) => (b.resolvedAt ?? b.date).localeCompare(a.resolvedAt ?? a.date))
			.slice(0, 5);
	});

	function promptAccept(doc: InventoryDocument): void {
		selectedDoc = doc;
		confirmOpen = true;
	}

	async function handleAccept(): Promise<void> {
		if (!session.user || !selectedDoc) return;
		try {
			const updated = await receiveTransfer(selectedDoc.id, session.user);
			const divName = updated.toDivisionId
				? (divisionMap.get(updated.toDivisionId)?.name ?? 'division')
				: 'division';
			toast.success(`Accepted ${updated.refNo} into ${divName} stock.`);
			session.notifyDataChanged();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Unable to accept transfer.');
		}
	}
</script>

<svelte:head>
	<title>Receive Transfers — StockFlow</title>
</svelte:head>

<PageHeader
	title="Receive"
	subtitle="Accept incoming shipments from Central Warehouse into your division's stock."
>
	{#snippet actions()}
		{#if allowed}
			<a href="/transactions/cancel-receive" class="btn btn-outline btn-sm border-base-300 bg-base-100">
				Need to reject? Cancel Receive →
			</a>
		{/if}
	{/snippet}
</PageHeader>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">Only Division Staff and Admin can accept incoming transfers.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else if loading}
	<div class="flex items-center justify-center py-16">
		<span class="loading loading-spinner loading-md text-primary"></span>
	</div>
{:else}
	{#if session.user?.role === 'admin'}
		<div class="mb-4 flex items-center gap-2">
			<label for="receive-div-filter" class="text-xs font-medium text-base-content/65">
				Division:
			</label>
			<select id="receive-div-filter" class="select select-sm w-52" bind:value={divisionFilter}>
				<option value="all">All divisions</option>
				{#each operationalDivisions as div (div.id)}
					<option value={div.id}>{div.name} ({div.code})</option>
				{/each}
			</select>
		</div>
	{/if}

	<!-- Pending Queue -->
	<section class="mb-8 space-y-3">
		<h2 class="text-base font-semibold text-base-content">
			Pending Incoming ({visiblePending.length})
		</h2>

		{#if visiblePending.length === 0}
			<div class="rounded-xl border border-base-300 bg-base-100 px-6 py-12 text-center text-sm text-base-content/60">
				All caught up — no pending transfers waiting to be received.
			</div>
		{:else}
			<div class="grid gap-4 lg:grid-cols-2">
				{#each visiblePending as doc (doc.id)}
					<DocumentCard {doc} {divisions} {items}>
						{#snippet actions()}
							<button
								type="button"
								class="btn btn-primary btn-sm"
								onclick={() => promptAccept(doc)}
							>
								Accept Receive
							</button>
						{/snippet}
					</DocumentCard>
				{/each}
			</div>
		{/if}
	</section>

	<!-- Recently Received -->
	<section class="space-y-3">
		<h2 class="text-base font-semibold text-base-content">Recently Received</h2>
		{#if recentlyReceived.length === 0}
			<p class="rounded-xl border border-base-300 bg-base-100 px-6 py-8 text-center text-sm text-base-content/55">
				No completed receipts yet in this scope.
			</p>
		{:else}
			<div class="grid gap-4 lg:grid-cols-2">
				{#each recentlyReceived as doc (doc.id)}
					<DocumentCard {doc} {divisions} {items} />
				{/each}
			</div>
		{/if}
	</section>

	<ConfirmModal
		bind:open={confirmOpen}
		title="Accept incoming transfer?"
		message={selectedDoc
			? `Confirm that all ${selectedDoc.lines.length} item line${selectedDoc.lines.length === 1 ? '' : 's'} in ${selectedDoc.refNo} have physically arrived. Stock will be added to ${selectedDoc.toDivisionId ? (divisionMap.get(selectedDoc.toDivisionId)?.name ?? 'the division') : 'the division'} immediately.`
			: ''}
		confirmLabel="Accept Receive"
		variant="primary"
		onConfirm={handleAccept}
	/>
{/if}