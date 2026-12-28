<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import LineItemEditor from '#lib/components/inventory/LineItemEditor.svelte';
	import StatusBadge from '#lib/components/inventory/StatusBadge.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import {
		getReceiveStockDocuments,
		receiveStock
	} from '#lib/services/inventory.service.ts';
	import { getDivisions, getItemSummaries } from '#lib/services/master.service.ts';
	import { todayIsoDate } from '#lib/services/storage.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, DocumentLine, InventoryDocument, Item } from '#lib/types/models.ts';

	const allowed = $derived(session.user ? canAccess(session.user.role, 'tx.receive-stock') : false);

	let divisions = $state<Division[]>([]);
	let items = $state<Item[]>([]);
	let documents = $state<InventoryDocument[]>([]);
	let loading = $state(true);

	// Form state
	let date = $state(todayIsoDate());
	let note = $state('');
	let refNumber = $state('');
	let lines = $state<DocumentLine[]>([]);
	let formError = $state('');
	let submitting = $state(false);

	let requestSeq = 0;

	async function loadData(): Promise<void> {
		const seq = ++requestSeq;
		loading = true;
		try {
			const [divData, itemData, docData] = await Promise.all([
				getDivisions(),
				getItemSummaries(),
				getReceiveStockDocuments()
			]);
			if (seq === requestSeq) {
				divisions = divData;
				items = itemData;
				documents = docData;
			}
		} catch (err) {
			if (seq === requestSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load Receive Stock data.');
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed) {
			void loadData();
		} else {
			loading = false;
		}
	});

	const centralDivision = $derived(divisions.find((d) => d.isCentral && d.isActive) ?? null);
	const itemMap = $derived(new Map(items.map((i) => [i.id, i])));

	const canSubmit = $derived(
		Boolean(centralDivision) &&
			Boolean(refNumber.trim()) &&
			lines.length > 0 &&
			lines.every((l) => Number.isFinite(l.qty) && l.qty > 0)
	);

	const recentReceipts = $derived(
		[...documents]
			.filter((doc) => doc.type === 'RECEIVE_STOCK')
			.reverse()
			.sort((a, b) => b.date.localeCompare(a.date))
			.slice(0, 5)
	);

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user) return;

		formError = '';
		submitting = true;
		try {
			await receiveStock(
				{ toDivisionId: centralDivision?.id ?? '', date, note, refNumber, lines },
				session.user
			);
			toast.success(`Recorded ${refNumber.trim()} into ${centralDivision?.name ?? 'Central Warehouse'}.`);
			lines = [];
			note = '';
			refNumber = '';
			date = todayIsoDate();
			session.notifyDataChanged();
		} catch (err) {
			formError = err instanceof Error ? err.message : 'Unable to record supplier receipt.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Receive Stock — StockFlow</title>
</svelte:head>

<PageHeader
	title="Receive Stock"
	subtitle="Record incoming supplier deliveries straight into Central Warehouse."
/>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">Only Admin and Central Warehouse can record incoming supplier stock.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else if loading}
	<div class="flex items-center justify-center py-16">
		<span class="loading loading-spinner loading-md text-primary"></span>
	</div>
{:else}
	<form class="card mb-6 border border-base-300 bg-base-100 shadow-xs" onsubmit={handleSubmit}>
		<div class="card-body gap-5">
			{#if !centralDivision}
				<div class="alert alert-error text-sm">
					<span>No active Central Warehouse division is configured. Configure one in Master Data first.</span>
				</div>
			{/if}

			{#if formError}
				<div class="alert alert-error py-2.5 text-sm" role="alert">
					<span>{formError}</span>
				</div>
			{/if}

			<!-- Header Fields -->
			<div class="grid gap-4 md:grid-cols-3">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Receiving Warehouse</legend>
					<input
						type="text"
						class="input w-full"
						value={centralDivision ? `${centralDivision.name} (${centralDivision.code})` : 'Not configured'}
						disabled
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Receipt Date</legend>
					<input
						type="date"
						class="input w-full"
						bind:value={date}
						required
						disabled={submitting}
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Reference Number</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="e.g. 123/PO/26"
						bind:value={refNumber}
						required
						disabled={submitting}
					/>
				</fieldset>

				<fieldset class="fieldset md:col-span-3">
					<legend class="fieldset-legend">Notes (optional)</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="e.g. Supplier A"
						bind:value={note}
						disabled={submitting}
					/>
				</fieldset>
			</div>

			<!-- Reusable Multi-Item Rows -->
			<LineItemEditor bind:lines {items} mode="add" disabled={submitting || !centralDivision} />

			<div class="flex flex-col gap-3 border-t border-base-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
				<p class="text-xs text-base-content/55">
					Enter the supplier reference number. Item notes can be added on each line.
				</p>
				<div class="flex items-center gap-2">
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						disabled={submitting || (lines.length === 0 && !note && !refNumber)}
						onclick={() => {
							lines = [];
							note = '';
							refNumber = '';
							formError = '';
						}}
					>
						Clear
					</button>
					<button
						type="submit"
						class="btn btn-primary btn-sm"
						disabled={submitting || !canSubmit}
					>
						{#if submitting}
							<span class="loading loading-spinner loading-xs"></span>
						{/if}
						Save Receive Stock
					</button>
				</div>
			</div>
		</div>
	</form>

	<!-- Recent Supplier Receipts -->
	<section class="card border border-base-300 bg-base-100 shadow-xs">
		<div class="card-body gap-3 p-0">
			<div class="border-b border-base-300 px-5 py-3.5">
				<h2 class="text-base font-semibold text-base-content">Recent Receive Stock Documents</h2>
			</div>
			{#if recentReceipts.length === 0}
				<p class="px-5 py-8 text-center text-sm text-base-content/55">
					No incoming supplier receipts yet.
				</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="table table-zebra table-sm">
						<thead>
							<tr class="text-base-content/60">
								<th>Date</th>
								<th>Ref No</th>
								<th>Status</th>
								<th>Items</th>
								<th>Note</th>
								<th>By</th>
							</tr>
						</thead>
						<tbody>
							{#each recentReceipts as doc (doc.id)}
								<tr>
									<td class="whitespace-nowrap text-xs text-base-content/75">{doc.date}</td>
									<td class="font-mono text-xs font-semibold whitespace-nowrap">{doc.refNo}</td>
									<td><StatusBadge status={doc.status} /></td>
									<td class="text-xs text-base-content/75">
										{doc.lines.length} line{doc.lines.length === 1 ? '' : 's'}
										{#if doc.lines[0]}
											<span class="text-base-content/50">
												({itemMap.get(doc.lines[0].itemId)?.name ?? doc.lines[0].itemId}{doc.lines.length > 1 ? `, +${doc.lines.length - 1} more` : ''})
											</span>
										{/if}
									</td>
									<td class="text-xs text-base-content/65">{doc.note || '-'}</td>
									<td class="whitespace-nowrap text-xs text-base-content/70">{doc.createdBy}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	</section>
{/if}