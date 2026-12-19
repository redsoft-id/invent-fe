<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import ConfirmModal from '#lib/components/ui/ConfirmModal.svelte';
	import {
		getDivisionSummaries,
		saveDivision,
		setDivisionActive,
		type DivisionSummary
	} from '#lib/services/master.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';

	const allowed = $derived(session.user ? canAccess(session.user.role, 'master.divisions') : false);

	let rows = $state<DivisionSummary[]>([]);
	let loading = $state(true);
	let search = $state('');
	let statusFilter = $state<'all' | 'active' | 'inactive'>('all');

	// Form modal state
	let formModal: HTMLDialogElement | undefined = $state();
	let editingId = $state<string | undefined>(undefined);
	let editingWasCentral = $state(false);
	let formCode = $state('');
	let formName = $state('');
	let formIsCentral = $state(false);
	let formError = $state('');
	let saving = $state(false);

	// Deactivate confirmation state
	let confirmOpen = $state(false);
	let targetDivision = $state<DivisionSummary | null>(null);

	let requestSeq = 0;

	async function loadDivisions(): Promise<void> {
		const seq = ++requestSeq;
		loading = true;
		try {
			const data = await getDivisionSummaries();
			if (seq === requestSeq) rows = data;
		} catch (err) {
			if (seq === requestSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load divisions.');
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed) {
			void loadDivisions();
		} else {
			loading = false;
		}
	});

	const hasCentral = $derived(rows.some((d) => d.isCentral));

	const filteredRows = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return rows.filter((row) => {
			if (statusFilter === 'active' && !row.isActive) return false;
			if (statusFilter === 'inactive' && row.isActive) return false;
			if (!q) return true;
			return row.code.toLowerCase().includes(q) || row.name.toLowerCase().includes(q);
		});
	});

	function openCreate(): void {
		editingId = undefined;
		editingWasCentral = false;
		formCode = '';
		formName = '';
		formIsCentral = false;
		formError = '';
		formModal?.showModal();
	}

	function openEdit(row: DivisionSummary): void {
		editingId = row.id;
		editingWasCentral = row.isCentral;
		formCode = row.code;
		formName = row.name;
		formIsCentral = row.isCentral;
		formError = '';
		formModal?.showModal();
	}

	async function handleSave(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user) return;
		formError = '';
		saving = true;

		try {
			const saved = await saveDivision(
				{
					id: editingId,
					code: formCode,
					name: formName,
					isCentral: formIsCentral
				},
				session.user
			);
			formModal?.close();
			toast.success(
				editingId ? `Updated division ${saved.name}.` : `Created division ${saved.name}.`
			);
			session.notifyDataChanged();
		} catch (err) {
			formError = err instanceof Error ? err.message : 'Unable to save division.';
		} finally {
			saving = false;
		}
	}

	function promptToggleActive(row: DivisionSummary): void {
		if (!row.isActive) {
			void runToggleActive(row, true);
			return;
		}
		targetDivision = row;
		confirmOpen = true;
	}

	async function runToggleActive(row: DivisionSummary, nextActive: boolean): Promise<void> {
		if (!session.user) return;
		try {
			await setDivisionActive(row.id, nextActive, session.user);
			toast.success(
				nextActive ? `Reactivated ${row.name}.` : `Deactivated ${row.name}.`
			);
			session.notifyDataChanged();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Unable to update division status.');
		}
	}
</script>

<svelte:head>
	<title>Divisions — StockFlow</title>
</svelte:head>

<PageHeader
	title="Divisions"
	subtitle="Manage Central Warehouse and operational divisions."
>
	{#snippet actions()}
		{#if allowed}
			<button type="button" class="btn btn-primary btn-sm" onclick={openCreate}>
				+ Add Division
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
			placeholder="Search code or division name..."
			bind:value={search}
		/>

		<div class="flex items-center gap-2">
			<select class="select select-sm w-36" aria-label="Filter by status" bind:value={statusFilter}>
				<option value="all">All statuses</option>
				<option value="active">Active</option>
				<option value="inactive">Inactive</option>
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
				No divisions match your current filter.
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="table table-zebra table-sm">
					<thead>
						<tr class="text-base-content/60">
							<th>Code</th>
							<th>Division</th>
							<th>Type</th>
							<th class="text-right">Active Users</th>
							<th class="text-right">On-Hand Units</th>
							<th>Status</th>
							<th class="text-right">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#each filteredRows as row (row.id)}
							<tr class={!row.isActive ? 'opacity-65' : ''}>
								<td class="font-mono text-xs font-semibold whitespace-nowrap">{row.code}</td>
								<td>
									<div class="font-medium text-base-content">{row.name}</div>
									{#if row.pendingTransferCount > 0}
										<div class="text-[11px] text-warning">
											{row.pendingTransferCount} pending transfer{row.pendingTransferCount === 1 ? '' : 's'}
										</div>
									{/if}
								</td>
								<td>
									{#if row.isCentral}
										<span class="badge badge-info badge-soft badge-sm whitespace-nowrap">Central</span>
									{:else}
										<span class="badge badge-ghost badge-sm whitespace-nowrap">Operational</span>
									{/if}
								</td>
								<td class="text-right font-mono text-xs">{row.activeUserCount}</td>
								<td class="text-right font-mono text-xs">{row.totalOnHand}</td>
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
											disabled={row.isCentral && row.isActive}
											title={row.isCentral ? 'Central Warehouse cannot be deactivated' : undefined}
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
				{editingId ? 'Edit Division' : 'Add Division'}
			</h3>
			<p class="mt-0.5 text-xs text-base-content/60">
				Codes are stored uppercase and must be unique.
			</p>

			{#if formError}
				<div class="alert alert-error mt-4 py-2 text-sm" role="alert">
					<span>{formError}</span>
				</div>
			{/if}

			<form class="mt-4 space-y-3" onsubmit={handleSave}>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Division Code</legend>
					<input
						type="text"
						class="input w-full uppercase"
						placeholder="FIN"
						maxlength="12"
						bind:value={formCode}
						required
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Division Name</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="Finance"
						bind:value={formName}
						required
					/>
				</fieldset>

				<label class="mt-2 flex cursor-pointer items-start gap-3 rounded-lg border border-base-300 p-3">
					<input
						type="checkbox"
						class="checkbox checkbox-primary checkbox-sm mt-0.5"
						bind:checked={formIsCentral}
						disabled={editingWasCentral || (hasCentral && !editingWasCentral)}
					/>
					<span class="text-sm">
						<span class="block font-medium text-base-content">Central Warehouse</span>
						<span class="block text-xs text-base-content/60">
							{#if editingWasCentral}
								Designated supplier-receipt hub (required).
							{:else if hasCentral}
								Another Central Warehouse is already configured.
							{:else}
								Receives external supplier stock and sends transfers to divisions.
							{/if}
						</span>
					</span>
				</label>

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
						{editingId ? 'Save Changes' : 'Create Division'}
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
		title="Deactivate division?"
		message={targetDivision
			? `${targetDivision.name} will be hidden from new Send and Consume forms. Historical reports remain intact.`
			: ''}
		confirmLabel="Deactivate"
		variant="error"
		onConfirm={async () => {
			if (targetDivision) await runToggleActive(targetDivision, false);
		}}
	/>
{/if}