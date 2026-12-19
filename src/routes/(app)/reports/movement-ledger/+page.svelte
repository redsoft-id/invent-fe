<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import StatusBadge from '#lib/components/inventory/StatusBadge.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import { getDivisions } from '#lib/services/master.service.ts';
	import {
		getMovementLedgerReport,
		type EnrichedLedgerEntry
	} from '#lib/services/report.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, LedgerMovementType } from '#lib/types/models.ts';

	const MOVEMENT_OPTIONS: { value: LedgerMovementType; label: string }[] = [
		{ value: 'RECEIVE_STOCK', label: 'Receive Stock' },
		{ value: 'SEND_OUT', label: 'Send Out' },
		{ value: 'RECEIVE_IN', label: 'Receive In' },
		{ value: 'SEND_CANCEL_RETURN', label: 'Cancel Return' },
		{ value: 'CONSUME', label: 'Consumed' }
	];

	const allowed = $derived(session.user ? canAccess(session.user.role, 'report.ledger') : false);

	let divisions = $state<Division[]>([]);
	let rows = $state<EnrichedLedgerEntry[]>([]);
	let loading = $state(true);

	// Filters
	let initializedFilter = $state(false);
	let divisionFilter = $state('all');
	let movementFilter = $state<'all' | LedgerMovementType>('all');
	let dateFrom = $state('');
	let dateTo = $state('');
	let search = $state('');

	let initSeq = 0;
	let querySeq = 0;

	function defaultDivisionForUser(): string {
		const user = session.user;
		if (!user) return 'all';
		if (user.role === 'staff') return user.divisionId ?? '';
		if (user.role === 'central') {
			return divisions.find((d) => d.isCentral)?.id ?? user.divisionId ?? 'all';
		}
		return 'all';
	}

	async function loadDivisionsAndInit(): Promise<void> {
		const seq = ++initSeq;
		try {
			const divData = await getDivisions();
			if (seq !== initSeq) return;
			divisions = divData;
			if (!initializedFilter) {
				divisionFilter = defaultDivisionForUser();
				initializedFilter = true;
			}
		} catch (err) {
			if (seq === initSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load divisions.');
				loading = false;
			}
		}
	}

	const invalidDateRange = $derived(Boolean(dateFrom && dateTo && dateFrom > dateTo));

	async function loadLedger(): Promise<void> {
		const user = session.user;
		if (!user || !initializedFilter) return;

		if (invalidDateRange) {
			rows = [];
			loading = false;
			return;
		}

		const seq = ++querySeq;
		loading = true;
		try {
			const data = await getMovementLedgerReport(
				{
					divisionId: divisionFilter,
					movementType: movementFilter,
					dateFrom,
					dateTo,
					search
				},
				user
			);
			if (seq === querySeq) rows = data;
		} catch (err) {
			if (seq === querySeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load movement ledger.');
			}
		} finally {
			if (seq === querySeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed && session.user) {
			void loadDivisionsAndInit();
		} else {
			loading = false;
		}
	});

	$effect(() => {
		void session.dataVersion;
		void divisionFilter;
		void movementFilter;
		void dateFrom;
		void dateTo;
		void search;
		if (allowed && session.user && initializedFilter) {
			void loadLedger();
		}
	});

	const divisionMap = $derived(new Map(divisions.map((d) => [d.id, d])));
	const selectedDivision = $derived(
		divisionFilter !== 'all' ? (divisionMap.get(divisionFilter) ?? null) : null
	);

	const inRowCount = $derived(rows.filter((r) => r.qtyChange > 0).length);
	const outRowCount = $derived(rows.filter((r) => r.qtyChange < 0).length);

	// Only compute net unit total when every row refers to the exact same SKU
	const netQtySummary = $derived.by(() => {
		if (rows.length === 0) return { label: '—', desc: 'No matching entries' };
		const firstItemId = rows[0].itemId;
		const singleItem = rows.every((r) => r.itemId === firstItemId);
		if (!singleItem) {
			return { label: 'Mixed', desc: 'Filter to 1 item for net qty' };
		}
		const net = Number(rows.reduce((sum, r) => sum + r.qtyChange, 0).toFixed(4));
		return {
			label: `${net > 0 ? `+${net}` : net} ${rows[0].itemUnit}`,
			desc: `${rows[0].itemSku} net change`
		};
	});

	const hasActiveFilters = $derived(
		Boolean(search.trim()) ||
			movementFilter !== 'all' ||
			Boolean(dateFrom) ||
			Boolean(dateTo) ||
			(session.user?.role !== 'staff' && divisionFilter !== defaultDivisionForUser())
	);

	function resetFilters(): void {
		search = '';
		movementFilter = 'all';
		dateFrom = '';
		dateTo = '';
		divisionFilter = defaultDivisionForUser();
	}

	function counterpartyHint(entry: EnrichedLedgerEntry): string {
		if (entry.movementType === 'RECEIVE_STOCK') return 'from External Supplier';
		if (entry.movementType === 'CONSUME') return 'internal usage';
		if (entry.movementType === 'SEND_OUT') {
			return entry.counterpartyDivisionName ? `to ${entry.counterpartyDivisionName}` : '';
		}
		if (entry.movementType === 'RECEIVE_IN' || entry.movementType === 'SEND_CANCEL_RETURN') {
			return entry.counterpartyDivisionName ? `from ${entry.counterpartyDivisionName}` : '';
		}
		return '';
	}
</script>

<svelte:head>
	<title>Stock Movement Ledger — StockFlow</title>
</svelte:head>

<PageHeader
	title="Stock Movement Ledger"
	subtitle="Append-only audit trail showing one row per item line and its parent reference ID."
>
	{#snippet actions()}
		<a href="/reports/stock-balance" class="btn btn-outline btn-sm border-base-300 bg-base-100">
			← Stock Balance
		</a>
	{/snippet}
</PageHeader>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">You do not have permission to view movement ledger reports.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else}
	<!-- Summary Strip -->
	<section class="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">Ledger Rows</div>
				<div class="stat-value text-2xl">{rows.length}</div>
				<div class="stat-desc text-base-content/55">
					{selectedDivision ? selectedDivision.name : 'All divisions'}
				</div>
			</div>
		</div>

		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">IN / Return Lines</div>
				<div class="stat-value text-2xl text-success">{inRowCount}</div>
				<div class="stat-desc text-base-content/55">Positive stock entries</div>
			</div>
		</div>

		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">OUT / Consumed Lines</div>
				<div class="stat-value text-2xl text-error">{outRowCount}</div>
				<div class="stat-desc text-base-content/55">Negative stock entries</div>
			</div>
		</div>

		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">Net Quantity</div>
				<div class="stat-value text-2xl">{netQtySummary.label}</div>
				<div class="stat-desc text-base-content/55">{netQtySummary.desc}</div>
			</div>
		</div>
	</section>

	<!-- Filters -->
	<div class="mb-4 rounded-xl border border-base-300 bg-base-100 p-4 shadow-xs">
		<div class="grid gap-3 md:grid-cols-12 md:items-end">
			<fieldset class="fieldset md:col-span-3">
				<legend class="fieldset-legend text-xs">Search</legend>
				<input
					type="search"
					class="input input-sm w-full"
					placeholder="Ref no, SKU, item, note, or user..."
					bind:value={search}
				/>
			</fieldset>

			<fieldset class="fieldset md:col-span-2">
				<legend class="fieldset-legend text-xs">Division</legend>
				{#if session.user?.role === 'staff'}
					<input
						type="text"
						class="input input-sm w-full"
						value={selectedDivision ? selectedDivision.name : 'Unassigned'}
						disabled
					/>
				{:else}
					<select class="select select-sm w-full" bind:value={divisionFilter}>
						<option value="all">All divisions</option>
						{#each divisions as div (div.id)}
							<option value={div.id}>
								{div.name} ({div.code}){!div.isActive ? ' — inactive' : ''}
							</option>
						{/each}
					</select>
				{/if}
			</fieldset>

			<fieldset class="fieldset md:col-span-2">
				<legend class="fieldset-legend text-xs">Movement Type</legend>
				<select class="select select-sm w-full" bind:value={movementFilter}>
					<option value="all">All types</option>
					{#each MOVEMENT_OPTIONS as opt (opt.value)}
						<option value={opt.value}>{opt.label}</option>
					{/each}
				</select>
			</fieldset>

			<fieldset class="fieldset md:col-span-2">
				<legend class="fieldset-legend text-xs">From Date</legend>
				<input type="date" class="input input-sm w-full" bind:value={dateFrom} />
			</fieldset>

			<fieldset class="fieldset md:col-span-2">
				<legend class="fieldset-legend text-xs">To Date</legend>
				<input type="date" class="input input-sm w-full" bind:value={dateTo} />
			</fieldset>

			<div class="md:col-span-1 md:text-right">
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={!hasActiveFilters}
					onclick={resetFilters}
				>
					Reset
				</button>
			</div>
		</div>

		{#if invalidDateRange}
			<p class="mt-2 text-xs font-medium text-warning" role="alert">
				"From Date" cannot be later than "To Date".
			</p>
		{/if}
	</div>

	<!-- Table -->
	<section class="card border border-base-300 bg-base-100 shadow-xs">
		{#if loading}
			<div class="flex items-center justify-center py-14">
				<span class="loading loading-spinner loading-md text-primary"></span>
			</div>
		{:else if rows.length === 0}
			<div class="px-6 py-12 text-center text-sm text-base-content/60">
				{invalidDateRange
					? 'Adjust the date range to view ledger movements.'
					: 'No ledger movements match your current filters.'}
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="table table-zebra table-sm">
					<thead>
						<tr class="text-base-content/60">
							<th>Date</th>
							<th>Ref No</th>
							<th>Movement</th>
							<th>Item</th>
							<th>Division</th>
							<th class="text-right">Qty</th>
							<th>By</th>
							<th>Note</th>
						</tr>
					</thead>
					<tbody>
						{#each rows as entry (entry.id)}
							{@const hint = counterpartyHint(entry)}
							<tr class={!entry.itemIsActive ? 'opacity-70' : ''}>
								<td class="whitespace-nowrap text-xs text-base-content/75">{entry.date}</td>
								<td class="font-mono text-xs font-semibold whitespace-nowrap">{entry.refNo}</td>
								<td><StatusBadge movement={entry.movementType} /></td>
								<td>
									<div class="font-medium text-base-content">
										{entry.itemName}
										{#if !entry.itemIsActive}
											<span class="badge badge-neutral badge-soft badge-xs ml-1">inactive</span>
										{/if}
									</div>
									<div class="font-mono text-[11px] text-base-content/50">{entry.itemSku}</div>
								</td>
								<td class="whitespace-nowrap">
									<div class="text-xs font-medium text-base-content/85">{entry.divisionName}</div>
									{#if hint}
										<div class="text-[11px] text-base-content/50">{hint}</div>
									{/if}
								</td>
								<td
									class={`text-right font-mono text-xs font-semibold whitespace-nowrap ${
										entry.qtyChange > 0 ? 'text-success' : 'text-error'
									}`}
								>
									{entry.qtyChange > 0 ? `+${entry.qtyChange}` : entry.qtyChange}
									<span class="font-sans font-normal text-base-content/50">
										{entry.itemUnit}
									</span>
								</td>
								<td class="whitespace-nowrap text-xs text-base-content/70">{entry.actorName}</td>
								<td class="max-w-xs truncate text-xs text-base-content/65" title={entry.note}>
									{entry.note || '-'}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
{/if}