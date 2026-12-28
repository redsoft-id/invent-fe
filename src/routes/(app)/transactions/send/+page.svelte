<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import DocumentCard from '#lib/components/inventory/DocumentCard.svelte';
	import LineItemEditor from '#lib/components/inventory/LineItemEditor.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import {
		getPendingTransfers,
		getStockBalanceMap,
		sendTransfer
	} from '#lib/services/inventory.service.ts';
	import { getDivisions, getItemSummaries } from '#lib/services/master.service.ts';
	import { todayIsoDate } from '#lib/services/storage.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, DocumentLine, InventoryDocument, Item, User } from '#lib/types/models.ts';

	const allowed = $derived(session.user ? canAccess(session.user.role, 'tx.send') : false);

	let divisions = $state<Division[]>([]);
	let items = $state<Item[]>([]);
	let documents = $state<InventoryDocument[]>([]);
	let centralOnHand = $state<Record<string, number>>({});
	let loading = $state(true);

	// Form state
	let toDivisionId = $state('');
	let date = $state(todayIsoDate());
	let note = $state('');
	let lines = $state<DocumentLine[]>([]);
	let formError = $state('');
	let submitting = $state(false);

	let requestSeq = 0;

	async function loadData(actor: User): Promise<void> {
		const seq = ++requestSeq;
		loading = true;
		try {
			const [divData, itemData, pendingTransfers] = await Promise.all([
				getDivisions(),
				getItemSummaries(),
				getPendingTransfers(actor)
			]);
			const central = divData.find((d) => d.isCentral && d.isActive);
			const stockMap = central ? await getStockBalanceMap(central.id) : {};

			if (seq === requestSeq) {
				divisions = divData;
				items = itemData;
				documents = pendingTransfers;
				centralOnHand = stockMap;

				const targetDivs = divData.filter((d) => !d.isCentral && d.isActive);
				if (!targetDivs.some((d) => d.id === toDivisionId)) {
					toDivisionId = targetDivs[0]?.id ?? '';
				}
			}
		} catch (err) {
			if (seq === requestSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load Send data.');
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		const user = session.user;
		if (!session.hydrated || !user) {
			return;
		}
		if (allowed) {
			void loadData(user);
		} else {
			loading = false;
		}
	});

	const centralDivision = $derived(divisions.find((d) => d.isCentral && d.isActive) ?? null);
	const targetDivisions = $derived(divisions.filter((d) => !d.isCentral && d.isActive));

	const canSubmit = $derived(
		Boolean(centralDivision) &&
			Boolean(toDivisionId) &&
			lines.length > 0 &&
			lines.every(
				(line) =>
					Number.isFinite(line.qty) &&
					line.qty > 0 &&
					line.qty <= (centralOnHand[line.itemId] ?? 0)
			)
	);

	const inTransitDocs = $derived(
		[...documents]
			.filter((doc) => doc.type === 'TRANSFER' && doc.status === 'PENDING')
			.reverse()
			.sort((a, b) => b.date.localeCompare(a.date))
	);

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user) return;
		if (!centralDivision) {
			formError = 'No active Central Warehouse division is configured.';
			return;
		}

		formError = '';
		submitting = true;
		try {
			const targetName =
				divisions.find((d) => d.id === toDivisionId)?.name ?? 'destination division';
			const refNumber = await sendTransfer(
				{ fromDivisionId: centralDivision.id, toDivisionId, date, note, lines },
				session.user
			);
			toast.success(`${refNumber} dispatched to ${targetName} (In-Transit).`);
			lines = [];
			note = '';
			date = todayIsoDate();
			session.notifyDataChanged();
		} catch (err) {
			formError = err instanceof Error ? err.message : 'Unable to send transfer.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Send Transfer — StockFlow</title>
</svelte:head>

<PageHeader
	title="Send Transfer"
	subtitle="Dispatch stock from Central Warehouse to an operational division (In-Transit mode)."
/>

{#if loading}
	<div class="flex items-center justify-center py-16">
		<span class="loading loading-spinner loading-md text-primary"></span>
	</div>
{:else if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">Only Admin and Central Warehouse can send transfers.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else}
	<div class="alert alert-info mb-5 border border-info/25 bg-info/10 text-sm text-base-content">
		<span>
			Submitting immediately deducts stock from Central and puts it in
			<strong class="whitespace-nowrap">In-Transit</strong> until the destination division clicks
			<strong>Receive</strong> or <strong>Cancel Receive</strong>.
		</span>
	</div>

	<form class="card mb-6 border border-base-300 bg-base-100 shadow-xs" onsubmit={handleSubmit}>
		<div class="card-body gap-5">
			{#if !centralDivision || targetDivisions.length === 0}
				<div class="alert alert-warning text-sm">
					<span>Configure an active Central Warehouse and at least one operational division in Master Data first.</span>
				</div>
			{/if}

			{#if formError}
				<div class="alert alert-error py-2.5 text-sm" role="alert">
					<span>{formError}</span>
				</div>
			{/if}

			<div class="grid gap-4 md:grid-cols-3">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Destination Division</legend>
					<select
						class="select w-full"
						bind:value={toDivisionId}
						required
						disabled={submitting || targetDivisions.length === 0}
					>
						<option value="" disabled>Select division...</option>
						{#each targetDivisions as div (div.id)}
							<option value={div.id}>{div.name} ({div.code})</option>
						{/each}
					</select>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Dispatch Date</legend>
					<input
						type="date"
						class="input w-full"
						bind:value={date}
						required
						disabled={submitting}
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Note / Crate Ref (optional)</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="e.g. Weekly crate #3"
						bind:value={note}
						disabled={submitting}
					/>
				</fieldset>
			</div>

			<LineItemEditor
				bind:lines
				{items}
				mode="deduct"
				availableByItemId={centralOnHand}
				disabled={submitting || !centralDivision || targetDivisions.length === 0}
			/>

			<div class="flex flex-col gap-3 border-t border-base-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
				<p class="text-xs text-base-content/55">
					From: <strong class="text-base-content/75">{centralDivision?.name ?? 'Central Warehouse'}</strong>
					· Ref <span class="font-mono">SND-xxx</span> auto-generated
				</p>
				<div class="flex items-center gap-2">
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						disabled={submitting || (lines.length === 0 && !note)}
						onclick={() => {
							lines = [];
							note = '';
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
						Dispatch Transfer
					</button>
				</div>
			</div>
		</div>
	</form>

	<!-- Currently In-Transit -->
	<section class="space-y-3">
		<div class="flex items-center justify-between">
			<h2 class="text-base font-semibold text-base-content">
				In-Transit Shipments ({inTransitDocs.length})
			</h2>
			<a href="/reports/stock-balance" class="btn btn-ghost btn-xs text-primary">
				View Stock Balance →
			</a>
		</div>

		{#if inTransitDocs.length === 0}
			<div class="rounded-xl border border-base-300 bg-base-100 px-6 py-10 text-center text-sm text-base-content/55">
				No shipments are currently awaiting confirmation.
			</div>
		{:else}
			<div class="grid gap-4 lg:grid-cols-2">
				{#each inTransitDocs as doc (doc.id)}
					<DocumentCard {doc} {divisions} {items} />
				{/each}
			</div>
		{/if}
	</section>
{/if}