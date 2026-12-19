<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import LineItemEditor from '#lib/components/inventory/LineItemEditor.svelte';
	import StatusBadge from '#lib/components/inventory/StatusBadge.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import {
		consumeStock,
		getDocuments,
		getOnHandMap
	} from '#lib/services/inventory.service.ts';
	import { getDivisions, getItemSummaries } from '#lib/services/master.service.ts';
	import { todayIsoDate } from '#lib/services/storage.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, DocumentLine, InventoryDocument, Item } from '#lib/types/models.ts';

	const allowed = $derived(
		session.user ? canAccess(session.user.role, 'tx.consume-stock') : false
	);

	let divisions = $state<Division[]>([]);
	let items = $state<Item[]>([]);
	let documents = $state<InventoryDocument[]>([]);
	let onHandMap = $state<Record<string, number>>({});
	let loading = $state(true);

	// Form state
	let selectedDivisionId = $state('');
	let date = $state(todayIsoDate());
	let note = $state('');
	let lines = $state<DocumentLine[]>([]);
	let formError = $state('');
	let submitting = $state(false);

	let baseSeq = 0;
	let stockSeq = 0;

	async function loadBaseData(): Promise<void> {
		const user = session.user;
		if (!user) return;

		const seq = ++baseSeq;
		loading = true;
		try {
			const [divData, itemData, docData] = await Promise.all([
				getDivisions(),
				getItemSummaries(),
				getDocuments()
			]);

			if (seq !== baseSeq) return;

			divisions = divData;
			items = itemData;
			documents = docData;

			if (user.role === 'staff') {
				selectedDivisionId = user.divisionId ?? '';
			} else {
				const ops = divData.filter((d) => !d.isCentral && d.isActive);
				if (!ops.some((d) => d.id === selectedDivisionId)) {
					selectedDivisionId = ops[0]?.id ?? '';
				}
			}

			if (selectedDivisionId) {
				await loadStockForDivision(selectedDivisionId);
			} else {
				onHandMap = {};
			}
		} catch (err) {
			if (seq === baseSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load Consume Stock data.');
			}
		} finally {
			if (seq === baseSeq) loading = false;
		}
	}

	async function loadStockForDivision(divisionId: string): Promise<void> {
		const seq = ++stockSeq;
		const map = await getOnHandMap(divisionId);
		if (seq === stockSeq) {
			onHandMap = map;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed && session.user) {
			void loadBaseData();
		} else {
			loading = false;
		}
	});

	const divisionMap = $derived(new Map(divisions.map((d) => [d.id, d])));
	const itemMap = $derived(new Map(items.map((i) => [i.id, i])));
	const operationalDivisions = $derived(divisions.filter((d) => !d.isCentral && d.isActive));

	const activeDivision = $derived(
		selectedDivisionId ? (divisionMap.get(selectedDivisionId) ?? null) : null
	);

	const canSubmit = $derived(
		Boolean(selectedDivisionId) &&
			lines.length > 0 &&
			lines.every(
				(line) =>
					Number.isFinite(line.qty) &&
					line.qty > 0 &&
					line.qty <= (onHandMap[line.itemId] ?? 0)
			)
	);

	const recentConsumptions = $derived.by(() => {
		const user = session.user;
		if (!user) return [];
		return [...documents]
			.filter((doc) => {
				if (doc.type !== 'CONSUME') return false;
				if (user.role === 'staff') return doc.fromDivisionId === user.divisionId;
				return true;
			})
			.reverse()
			.sort((a, b) => b.date.localeCompare(a.date))
			.slice(0, 5);
	});

	function handleDivisionChange(): void {
		formError = '';
		if (selectedDivisionId) {
			void loadStockForDivision(selectedDivisionId);
		} else {
			onHandMap = {};
		}
	}

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user) return;

		formError = '';
		submitting = true;
		try {
			const created = await consumeStock(
				{
					divisionId: session.user.role === 'admin' ? selectedDivisionId : undefined,
					date,
					note,
					lines
				},
				session.user
			);
			toast.success(
				`Recorded ${created.refNo} consumption for ${activeDivision?.name ?? 'division'}.`
			);
			lines = [];
			note = '';
			date = todayIsoDate();
			session.notifyDataChanged();
		} catch (err) {
			formError = err instanceof Error ? err.message : 'Unable to record consumption.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Consume Stock — StockFlow</title>
</svelte:head>

<PageHeader
	title="Consume Stock"
	subtitle="Record internal item usage and deduct directly from your division's on-hand balance."
/>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">Only Division Staff and Admin can record stock consumption.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else if loading}
	<div class="flex items-center justify-center py-16">
		<span class="loading loading-spinner loading-md text-primary"></span>
	</div>
{:else}
	<form class="card mb-6 border border-base-300 bg-base-100 shadow-xs" onsubmit={handleSubmit}>
		<div class="card-body gap-5">
			{#if formError}
				<div class="alert alert-error py-2.5 text-sm" role="alert">
					<span>{formError}</span>
				</div>
			{/if}

			<div class="grid gap-4 md:grid-cols-3">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Division</legend>
					{#if session.user?.role === 'staff'}
						<input
							type="text"
							class="input w-full"
							value={activeDivision ? `${activeDivision.name} (${activeDivision.code})` : 'Unassigned'}
							disabled
						/>
					{:else}
						<select
							class="select w-full"
							bind:value={selectedDivisionId}
							onchange={handleDivisionChange}
							required
							disabled={submitting || operationalDivisions.length === 0}
						>
							<option value="" disabled>Select operational division...</option>
							{#each operationalDivisions as div (div.id)}
								<option value={div.id}>{div.name} ({div.code})</option>
							{/each}
						</select>
					{/if}
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Usage Date</legend>
					<input
						type="date"
						class="input w-full"
						bind:value={date}
						required
						disabled={submitting}
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Note / Purpose (optional)</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="e.g. Monthly desk supplies"
						bind:value={note}
						disabled={submitting}
					/>
				</fieldset>
			</div>

			<LineItemEditor
				bind:lines
				{items}
				mode="deduct"
				availableByItemId={onHandMap}
				disabled={submitting || !selectedDivisionId}
			/>

			<div class="flex flex-col gap-3 border-t border-base-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
				<p class="text-xs text-base-content/55">
					A reference ID (e.g. <span class="font-mono">CON-002</span>) is generated automatically on submit.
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
						Save Consumption
					</button>
				</div>
			</div>
		</div>
	</form>

	<!-- Recent Consumption Documents -->
	<section class="card border border-base-300 bg-base-100 shadow-xs">
		<div class="card-body gap-3 p-0">
			<div class="border-b border-base-300 px-5 py-3.5">
				<h2 class="text-base font-semibold text-base-content">Recent Consumption Documents</h2>
			</div>
			{#if recentConsumptions.length === 0}
				<p class="px-5 py-8 text-center text-sm text-base-content/55">
					No consumption records yet in this scope.
				</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="table table-zebra table-sm">
						<thead>
							<tr class="text-base-content/60">
								<th>Date</th>
								<th>Ref No</th>
								<th>Division</th>
								<th>Status</th>
								<th>Items</th>
								<th>Note</th>
								<th>By</th>
							</tr>
						</thead>
						<tbody>
							{#each recentConsumptions as doc (doc.id)}
								{@const div = doc.fromDivisionId ? divisionMap.get(doc.fromDivisionId) : null}
								<tr>
									<td class="whitespace-nowrap text-xs text-base-content/75">{doc.date}</td>
									<td class="font-mono text-xs font-semibold whitespace-nowrap">{doc.refNo}</td>
									<td class="whitespace-nowrap text-xs text-base-content/75">
										{div?.name ?? doc.fromDivisionId ?? '-'}
									</td>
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