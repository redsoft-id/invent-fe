<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import { getDivisions } from '#lib/services/master.service.ts';
	import {
		getStockBalanceReport,
		type EnrichedStockBalanceRow
	} from '#lib/services/report.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division } from '#lib/types/models.ts';

	const allowed = $derived(session.user ? canAccess(session.user.role, 'report.balance') : false);

	let divisions = $state<Division[]>([]);
	let rows = $state<EnrichedStockBalanceRow[]>([]);
	let loading = $state(true);

	// Filters
	let initializedFilter = $state(false);
	let divisionFilter = $state('all');
	let search = $state('');
	let onlyInTransit = $state(false);
	let includeZero = $state(false);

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

	async function loadBalances(): Promise<void> {
		const user = session.user;
		if (!user || !initializedFilter) return;

		const seq = ++querySeq;
		loading = true;
		try {
			const data = await getStockBalanceReport(
				{
					divisionId: divisionFilter,
					search,
					onlyInTransit,
					includeZero
				},
				user
			);
			if (seq === querySeq) rows = data;
		} catch (err) {
			if (seq === querySeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load stock balance.');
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
		void search;
		void onlyInTransit;
		void includeZero;
		if (allowed && session.user && initializedFilter) {
			void loadBalances();
		}
	});

	const divisionMap = $derived(new Map(divisions.map((d) => [d.id, d])));
	const selectedDivision = $derived(
		divisionFilter !== 'all' ? (divisionMap.get(divisionFilter) ?? null) : null
	);

	const totalOnHand = $derived(
		Number(rows.reduce((sum, r) => sum + r.onHand, 0).toFixed(4))
	);

	// Avoid double-counting pending transfers when viewing all divisions
	const inTransitMetric = $derived.by(() => {
		if (selectedDivision?.isCentral) {
			return {
				label: 'Units In-Transit (Out)',
				value: Number(rows.reduce((sum, r) => sum + r.inTransitOut, 0).toFixed(4)),
				desc: 'Sent from Central, awaiting receipt'
			};
		}
		return {
			label: selectedDivision ? 'Units In-Transit (In)' : 'Units In-Transit',
			value: Number(rows.reduce((sum, r) => sum + r.inTransitIn, 0).toFixed(4)),
			desc: selectedDivision
				? 'Incoming to this division'
				: 'Counted once across pending transfers'
		};
	});

	const hasActiveFilters = $derived(
		Boolean(search.trim()) ||
			onlyInTransit ||
			includeZero ||
			(session.user?.role !== 'staff' && divisionFilter !== defaultDivisionForUser())
	);

	function resetFilters(): void {
		search = '';
		onlyInTransit = false;
		includeZero = false;
		divisionFilter = defaultDivisionForUser();
	}
</script>

<svelte:head>
	<title>Current Stock Balance — StockFlow</title>
</svelte:head>

<PageHeader
	title="Current Stock Balance"
	subtitle="Live on-hand and in-transit quantities per item and division."
>
	{#snippet actions()}
		<a href="/reports/movement-ledger" class="btn btn-outline btn-sm border-base-300 bg-base-100">
			Movement Ledger →
		</a>
	{/snippet}
</PageHeader>

{#if !allowed}
	<div class="alert alert-error border border-error/30 bg-error/10 text-base-content">
		<span class="text-sm">You do not have permission to view stock balance reports.</span>
		<a href="/dashboard" class="btn btn-outline btn-sm">Back to Dashboard</a>
	</div>
{:else}
	<!-- Summary Strip -->
	<section class="mb-5 grid gap-4 sm:grid-cols-3">
		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">Matching Balance Rows</div>
				<div class="stat-value text-2xl">{rows.length}</div>
				<div class="stat-desc text-base-content/55">
					{selectedDivision ? selectedDivision.name : 'All divisions'}
				</div>
			</div>
		</div>

		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">Total On-Hand Units</div>
				<div class="stat-value text-2xl">{totalOnHand}</div>
				<div class="stat-desc text-base-content/55">Sum across displayed rows</div>
			</div>
		</div>

		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat py-3.5">
				<div class="stat-title text-xs text-base-content/60">{inTransitMetric.label}</div>
				<div
					class={`stat-value text-2xl ${
						inTransitMetric.value > 0 ? 'text-warning' : 'text-base-content'
					}`}
				>
					{inTransitMetric.value}
				</div>
				<div class="stat-desc text-base-content/55">{inTransitMetric.desc}</div>
			</div>
		</div>
	</section>

	<!-- Filters -->
	<div class="mb-4 rounded-xl border border-base-300 bg-base-100 p-4 shadow-xs">
		<div class="grid gap-3 md:grid-cols-12 md:items-end">
			<fieldset class="fieldset md:col-span-4">
				<legend class="fieldset-legend text-xs">Search</legend>
				<input
					type="search"
					class="input input-sm w-full"
					placeholder="SKU, item name, unit, or division..."
					bind:value={search}
				/>
			</fieldset>

			<fieldset class="fieldset md:col-span-3">
				<legend class="fieldset-legend text-xs">Division</legend>
				{#if session.user?.role === 'staff'}
					<input
						type="text"
						class="input input-sm w-full"
						value={selectedDivision ? `${selectedDivision.name} (${selectedDivision.code})` : 'Unassigned'}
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

			<div class="flex flex-wrap items-center gap-4 pb-1 md:col-span-4">
				<label class="flex cursor-pointer items-center gap-2 text-xs text-base-content/80">
					<input
						type="checkbox"
						class="checkbox checkbox-warning checkbox-xs"
						bind:checked={onlyInTransit}
					/>
					<span>Only In-Transit</span>
				</label>

				<label class="flex cursor-pointer items-center gap-2 text-xs text-base-content/80">
					<input
						type="checkbox"
						class="checkbox checkbox-primary checkbox-xs"
						bind:checked={includeZero}
					/>
					<span>Show zero rows</span>
				</label>
			</div>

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
	</div>

	<!-- Table -->
	<section class="card border border-base-300 bg-base-100 shadow-xs">
		{#if loading}
			<div class="flex items-center justify-center py-14">
				<span class="loading loading-spinner loading-md text-primary"></span>
			</div>
		{:else if rows.length === 0}
			<div class="px-6 py-12 text-center text-sm text-base-content/60">
				No stock balance rows match your current filters.
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="table table-zebra table-sm">
					<thead>
						<tr class="text-base-content/60">
							<th>Division</th>
							<th>SKU</th>
							<th>Item</th>
							<th>Unit</th>
							<th class="text-right">On-Hand</th>
							<th class="text-right">Transit In</th>
							<th class="text-right">Transit Out</th>
						</tr>
					</thead>
					<tbody>
						{#each rows as row (`${row.divisionId}::${row.itemId}`)}
							<tr class={!row.itemIsActive ? 'opacity-70' : ''}>
								<td class="whitespace-nowrap">
									<div class="text-xs font-medium text-base-content">{row.divisionName}</div>
									<div class="font-mono text-[11px] text-base-content/50">{row.divisionCode}</div>
								</td>
								<td class="font-mono text-xs font-semibold whitespace-nowrap">{row.itemSku}</td>
								<td>
									<span class="font-medium text-base-content">{row.itemName}</span>
									{#if !row.itemIsActive}
										<span class="badge badge-neutral badge-soft badge-xs ml-1.5">inactive</span>
									{/if}
								</td>
								<td class="text-xs whitespace-nowrap text-base-content/70">{row.itemUnit}</td>
								<td class="text-right font-mono text-xs whitespace-nowrap">
									{#if row.onHand <= 0}
										<span class="font-semibold text-error">{row.onHand}</span>
									{:else}
										<span class="font-semibold text-base-content">{row.onHand}</span>
									{/if}
								</td>
								<td class="text-right font-mono text-xs whitespace-nowrap">
									{#if row.inTransitIn > 0}
										<span class="badge badge-warning badge-soft badge-sm font-mono">
											+{row.inTransitIn}
										</span>
									{:else}
										<span class="text-base-content/35">0</span>
									{/if}
								</td>
								<td class="text-right font-mono text-xs whitespace-nowrap">
									{#if row.inTransitOut > 0}
										<span class="badge badge-warning badge-soft badge-sm font-mono">
											{row.inTransitOut}
										</span>
									{:else}
										<span class="text-base-content/35">0</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
{/if}