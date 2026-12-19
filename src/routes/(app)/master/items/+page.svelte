<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import ConfirmModal from '#lib/components/ui/ConfirmModal.svelte';
	import {
		getItemSummaries,
		saveItem,
		setItemActive,
		type ItemSummary
	} from '#lib/services/master.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';

	const UNIT_SUGGESTIONS = ['pcs', 'box', 'pack', 'ream', 'roll', 'bottle', 'kg', 'liter', 'set'];

	const allowed = $derived(session.user ? canAccess(session.user.role, 'master.items') : false);

	let rows = $state<ItemSummary[]>([]);
	let loading = $state(true);
	let search = $state('');
	let statusFilter = $state<'all' | 'active' | 'inactive' | 'zero'>('all');

	// Form modal state
	let formModal: HTMLDialogElement | undefined = $state();
	let editingId = $state<string | undefined>(undefined);
	let formSku = $state('');
	let formName = $state('');
	let formUnit = $state('pcs');
	let formError = $state('');
	let saving = $state(false);

	// Deactivate confirmation state
	let confirmOpen = $state(false);
	let targetItem = $state<ItemSummary | null>(null);

	let requestSeq = 0;

	async function loadItems(): Promise<void> {
		const seq = ++requestSeq;
		loading = true;
		try {
			const data = await getItemSummaries();
			if (seq === requestSeq) rows = data;
		} catch (err) {
			if (seq === requestSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load items.');
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed) {
			void loadItems();
		} else {
			loading = false;
		}
	});

	const filteredRows = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return rows.filter((row) => {
			if (statusFilter === 'active' && !row.isActive) return false;
			if (statusFilter === 'inactive' && row.isActive) return false;
			if (statusFilter === 'zero' && (!row.isActive || row.totalOnHand > 0)) return false;
			if (!q) return true;
			return (
				row.sku.toLowerCase().includes(q) ||
				row.name.toLowerCase().includes(q) ||
				row.unit.toLowerCase().includes(q)
			);
		});
	});

	function openCreate(): void {
		editingId = undefined;
		formSku = '';
		formName = '';
		formUnit = 'pcs';
		formError = '';
		formModal?.showModal();
	}

	function openEdit(row: ItemSummary): void {
		editingId = row.id;
		formSku = row.sku;
		formName = row.name;
		formUnit = row.unit;
		formError = '';
		formModal?.showModal();
	}

	async function handleSave(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user) return;
		formError = '';
		saving = true;

		try {
			const saved = await saveItem(
				{
					id: editingId,
					sku: formSku,
					name: formName,
					unit: formUnit
				},
				session.user
			);
			formModal?.close();
			toast.success(editingId ? `Updated ${saved.name}.` : `Added ${saved.name}.`);
			session.notifyDataChanged();
		} catch (err) {
			formError = err instanceof Error ? err.message : 'Unable to save item.';
		} finally {
			saving = false;
		}
	}

	function promptToggleActive(row: ItemSummary): void {
		if (!row.isActive) {
			void runToggleActive(row, true);
			return;
		}
		targetItem = row;
		confirmOpen = true;
	}

	async function runToggleActive(row: ItemSummary, nextActive: boolean): Promise<void> {
		if (!session.user) return;
		try {
			await setItemActive(row.id, nextActive, session.user);
			toast.success(nextActive ? `Reactivated ${row.name}.` : `Deactivated ${row.name}.`);
			session.notifyDataChanged();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Unable to update item status.');
		}
	}
</script>

<svelte:head>
	<title>Items — StockFlow</title>
</svelte:head>

<PageHeader
	title="Items"
	subtitle="Maintain SKUs and units of measure. Inactive items stay hidden from new transactions."
>
	{#snippet actions()}
		{#if allowed}
			<button type="button" class="btn btn-primary btn-sm" onclick={openCreate}>
				+ Add Item
			</button>
		{/if}
	{/snippet}
</PageHeader>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">You do not have permission to access Master Data.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else}
	<!-- Filters -->
	<div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
		<input
			type="search"
			class="input input-sm w-full sm:max-w-xs"
			placeholder="Search SKU, item name, or unit..."
			bind:value={search}
		/>

		<div class="flex items-center gap-2">
			<select class="select select-sm w-40" aria-label="Filter items" bind:value={statusFilter}>
				<option value="all">All items</option>
				<option value="active">Active</option>
				<option value="inactive">Inactive</option>
				<option value="zero">Zero balance (active)</option>
			</select>
			<span class="text-xs text-base-content/55 whitespace-nowrap">
				{filteredRows.length} of {rows.length}
			</span>
		</div>
	</div>

	<!-- Table Card -->
	<section class="card border border-base-300 bg-base-100 shadow-xs">
		{#if loading}
			<div class="flex items-center justify-center py-14">
				<span class="loading loading-spinner loading-md text-primary"></span>
			</div>
		{:else if filteredRows.length === 0}
			<div class="px-6 py-12 text-center text-sm text-base-content/60">
				No items match your current filter.
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="table table-zebra table-sm">
					<thead>
						<tr class="text-base-content/60">
							<th>SKU</th>
							<th>Item Name</th>
							<th>Unit</th>
							<th class="text-right">Total On-Hand</th>
							<th class="text-right">In-Transit</th>
							<th>Status</th>
							<th class="text-right">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#each filteredRows as row (row.id)}
							<tr class={!row.isActive ? 'opacity-65' : ''}>
								<td class="font-mono text-xs font-semibold whitespace-nowrap">{row.sku}</td>
								<td class="font-medium text-base-content">{row.name}</td>
								<td class="text-xs text-base-content/70">{row.unit}</td>
								<td class="text-right font-mono text-xs whitespace-nowrap">
									{#if row.isActive && row.totalOnHand <= 0}
										<span class="font-semibold text-error">0</span>
									{:else}
										{row.totalOnHand}
									{/if}
								</td>
								<td class="text-right font-mono text-xs whitespace-nowrap">
									{#if row.totalInTransit > 0}
										<span class="badge badge-warning badge-soft badge-sm font-mono">
											{row.totalInTransit}
										</span>
									{:else}
										<span class="text-base-content/40">0</span>
									{/if}
								</td>
								<td>
									{#if row.isActive}
										<span class="badge badge-success badge-soft badge-sm">Active</span>
									{:else}
										<span class="badge badge-neutral badge-soft badge-sm">Inactive</span>
									{/if}
								</td>
								<td class="text-right whitespace-nowrap">
									<div class="inline-flex items-center gap-1">
										<button
											type="button"
											class="btn btn-ghost btn-xs"
											onclick={() => openEdit(row)}
										>
											Edit
										</button>
										<button
											type="button"
											class={`btn btn-ghost btn-xs ${
												row.isActive ? 'text-error' : 'text-success'
											}`}
											onclick={() => promptToggleActive(row)}
										>
											{row.isActive ? 'Deactivate' : 'Activate'}
										</button>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<!-- Create / Edit Modal -->
	<dialog bind:this={formModal} class="modal">
		<div class="modal-box max-w-md">
			<h3 class="text-lg font-bold text-base-content">
				{editingId ? 'Edit Item' : 'Add Item'}
			</h3>
			<p class="mt-0.5 text-xs text-base-content/60">
				Tracked by quantity and unit of measure only.
			</p>

			{#if formError}
				<div class="alert alert-error mt-4 py-2 text-sm" role="alert">
					<span>{formError}</span>
				</div>
			{/if}

			<form class="mt-4 space-y-3" onsubmit={handleSave}>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">SKU / Code</legend>
					<input
						type="text"
						class="input w-full uppercase"
						placeholder="MRK-BLU"
						bind:value={formSku}
						required
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Item Name</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="Whiteboard Marker (Blue)"
						bind:value={formName}
						required
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Unit of Measure</legend>
					<input
						type="text"
						class="input w-full"
						list="unit-suggestions"
						placeholder="pcs"
						bind:value={formUnit}
						required
					/>
					<datalist id="unit-suggestions">
						{#each UNIT_SUGGESTIONS as suggestion (suggestion)}
							<option value={suggestion}></option>
						{/each}
					</datalist>
				</fieldset>

				<div class="modal-action">
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						disabled={saving}
						onclick={() => formModal?.close()}
					>
						Cancel
					</button>
					<button type="submit" class="btn btn-primary btn-sm" disabled={saving}>
						{#if saving}
							<span class="loading loading-spinner loading-xs"></span>
						{/if}
						{editingId ? 'Save Changes' : 'Create Item'}
					</button>
				</div>
			</form>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button disabled={saving}>close</button>
		</form>
	</dialog>

	<ConfirmModal
		bind:open={confirmOpen}
		title="Deactivate item?"
		message={targetItem
			? `${targetItem.name} (${targetItem.sku}) will be hidden from new transaction dropdowns. Historical reports and any pending transfers remain intact.`
			: ''}
		confirmLabel="Deactivate"
		variant="error"
		onConfirm={async () => {
			if (targetItem) await runToggleActive(targetItem, false);
		}}
	/>
{/if}