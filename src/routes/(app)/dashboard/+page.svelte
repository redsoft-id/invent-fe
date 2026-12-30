<script lang="ts">
	import StatusBadge from '#lib/components/inventory/StatusBadge.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import {
		getDashboardData,
		type DashboardData
	} from '#lib/services/dashboard.service.ts';
	import { session } from '#lib/state/session.svelte.ts';

	interface StatCard {
		label: string;
		value: number;
		desc: string;
		tone?: 'default' | 'warning' | 'error' | 'success';
	}

	interface QuickAction {
		label: string;
		href: string;
		primary?: boolean;
	}

	let dashboard = $state<DashboardData | null>(null);
	let dashboardError = $state('');
	let loading = $state(false);
	let requestSeq = 0;

	async function loadDashboard(): Promise<void> {
		const user = session.user;
		const seq = ++requestSeq;
		if (!user) {
			dashboard = null;
			loading = false;
			return;
		}

		loading = true;
		dashboardError = '';
		try {
			const data = await getDashboardData(user);
			if (seq === requestSeq) dashboard = data;
		} catch (err) {
			if (seq === requestSeq) {
				dashboard = null;
				dashboardError = err instanceof Error ? err.message : 'Failed to load dashboard.';
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		void session.user?.id;
		void session.user?.role;
		void session.user?.divisionId;
		void loadDashboard();
	});

	const currentDivisionName = $derived(
		dashboard?.scope.divisionName ??
			(session.user?.role === 'admin'
				? 'All divisions'
				: session.user?.role === 'central'
					? 'Central Warehouse'
					: 'Your division')
	);

	const statCards = $derived.by<StatCard[]>(() => {
		if (!dashboard || !session.user) return [];

		if ('active_items_count' in dashboard.metrics) {
			const metrics = dashboard.metrics;
			return [
				{
					label: 'Active Items',
					value: metrics.active_items_count,
					desc: 'Active inventory items'
				},
				{
					label: 'Active Divisions',
					value: metrics.active_divisions_count,
					desc: 'Includes Central Warehouse'
				},
				{
					label: 'In-Transit Transfers',
					value: metrics.pending_transfers_count,
					desc: 'Awaiting division confirmation',
					tone: metrics.pending_transfers_count > 0 ? 'warning' : 'default'
				},
				{
					label: 'Zero-Balance Items',
					value: metrics.zero_balance_items_count,
					desc: 'Active items at 0 total stock',
					tone: metrics.zero_balance_items_count > 0 ? 'error' : 'success'
				}
			];
		}

		if ('central_units_on_hand' in dashboard.metrics) {
			const metrics = dashboard.metrics;
			return [
				{
					label: 'Units On-Hand',
					value: metrics.central_units_on_hand,
					desc: 'Available in Central Warehouse'
				},
				{
					label: 'In-Transit Shipments',
					value: metrics.pending_transfers_count,
					desc: 'Sent, awaiting acceptance',
					tone: metrics.pending_transfers_count > 0 ? 'warning' : 'default'
				},
				{
					label: 'Units In-Transit',
					value: metrics.units_in_transit,
					desc: 'Deducted from Central balance'
				},
				{
					label: 'Supplier Receipts',
					value: metrics.supplier_receipt_count,
					desc: 'Completed Receive Stock docs'
				}
			];
		}

		const metrics = dashboard.metrics;
		return [
			{
				label: 'Pending Receive',
				value: metrics.pending_receive_count,
				desc: 'Incoming deliveries to review',
				tone: metrics.pending_receive_count > 0 ? 'warning' : 'default'
			},
			{
				label: 'Items in Stock',
				value: metrics.skus_in_stock,
				desc: 'Unique SKUs with stock > 0'
			},
			{
				label: 'Units On-Hand',
				value: metrics.units_on_hand,
				desc: `Available in ${currentDivisionName}`
			},
			{
				label: 'Consumption Docs',
				value: metrics.consumption_docs_count,
				desc: 'Recorded usage submissions'
			}
		];
	});

	const quickActions = $derived.by<QuickAction[]>(() => {
		const role = session.user?.role;
		if (role === 'admin') {
			return [
				{ label: 'Manage Items', href: '/master/items', primary: true },
				{ label: 'Stock Balance', href: '/reports/stock-balance' },
				{ label: 'Movement Ledger', href: '/reports/movement-ledger' }
			];
		}
		if (role === 'central') {
			return [
				{ label: 'Send Transfer', href: '/transactions/send', primary: true },
				{ label: 'Receive Stock', href: '/transactions/receive-stock' },
				{ label: 'Stock Balance', href: '/reports/stock-balance' }
			];
		}
		return [
			{ label: 'Review Incoming', href: '/transactions/receive', primary: true },
			{ label: 'Consume Stock', href: '/transactions/consume-stock' },
			{ label: 'Stock Balance', href: '/reports/stock-balance' }
		];
	});

	const recentMovements = $derived(dashboard?.recentMovements ?? []);
	const pendingReceiveCount = $derived(
		dashboard && 'pending_receive_count' in dashboard.metrics
			? dashboard.metrics.pending_receive_count
			: 0
	);

	const valueToneClass: Record<NonNullable<StatCard['tone']>, string> = {
		default: 'text-base-content',
		warning: 'text-warning',
		error: 'text-error',
		success: 'text-success'
	};
</script>

<svelte:head>
	<title>Dashboard — StockFlow</title>
</svelte:head>

<PageHeader
	title="Welcome, {session.user?.name ?? ''}"
	subtitle="Scope: {currentDivisionName}"
>
	{#snippet actions()}
		{#each quickActions as action (action.href)}
			<a
				href={action.href}
				class={`btn btn-sm ${action.primary ? 'btn-primary' : 'btn-outline border-base-300 bg-base-100'}`}
			>
				{action.label}
			</a>
		{/each}
	{/snippet}
</PageHeader>

{#if pendingReceiveCount > 0}
	<div class="alert alert-warning mb-6 border border-warning/30 bg-warning/10 text-base-content">
		<span class="text-sm">
			You have <strong>{pendingReceiveCount}</strong> incoming transfer{pendingReceiveCount === 1 ? '' : 's'} waiting for acceptance or rejection.
		</span>
		<a href="/transactions/receive" class="btn btn-sm btn-warning">Open Receive Queue</a>
	</div>
{/if}

{#if loading}
	<div class="flex items-center justify-center py-14">
		<span class="loading loading-spinner loading-md text-primary"></span>
	</div>
{:else if dashboardError}
	<div class="alert alert-error mb-6 border border-error/30 bg-error/10 text-base-content" role="alert">
		<span class="text-sm">{dashboardError}</span>
		<button type="button" class="btn btn-sm btn-outline" onclick={() => void loadDashboard()}>
			Retry
		</button>
	</div>
{:else}
<!-- Summary Cards -->
<section class="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
	{#each statCards as card (card.label)}
		<div class="stats border border-base-300 bg-base-100 shadow-xs">
			<div class="stat">
				<div class="stat-title text-xs font-medium text-base-content/60">{card.label}</div>
				<div class={`stat-value text-3xl ${valueToneClass[card.tone ?? 'default']}`}>
					{card.value}
				</div>
				<div class="stat-desc text-base-content/55">{card.desc}</div>
			</div>
		</div>
	{/each}
</section>

<!-- 5-Row Recent Movements Preview -->
<section class="card border border-base-300 bg-base-100 shadow-xs">
	<div class="card-body gap-4 p-0">
		<div class="flex items-center justify-between border-b border-base-300 px-5 py-4">
			<div>
				<h2 class="text-base font-semibold text-base-content">Recent Movements</h2>
				<p class="text-xs text-base-content/60">Latest 5 ledger entries in your scope</p>
			</div>
			<a href="/reports/movement-ledger" class="btn btn-ghost btn-xs text-primary">
				View full ledger →
			</a>
		</div>

		{#if recentMovements.length === 0}
			<div class="px-5 py-10 text-center text-sm text-base-content/55">
				No movements recorded yet for this division.
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="table table-zebra table-sm">
					<thead>
						<tr class="text-base-content/60">
							<th>Date</th>
							<th>Ref No</th>
							<th>Type</th>
							<th>Item</th>
							<th>Division</th>
							<th class="text-right">Qty</th>
							<th>By</th>
						</tr>
					</thead>
					<tbody>
						{#each recentMovements as entry (entry.id)}
							<tr>
								<td class="whitespace-nowrap text-xs text-base-content/75">{entry.date}</td>
								<td class="font-mono text-xs font-medium whitespace-nowrap">{entry.refNo}</td>
								<td><StatusBadge movement={entry.movementType} /></td>
								<td>
									<div class="font-medium text-base-content">{entry.itemName}</div>
									<div class="text-[11px] text-base-content/50">{entry.sku}</div>
								</td>
								<td class="whitespace-nowrap text-xs text-base-content/75">
									{entry.divisionName}
								</td>
								<td
									class={`text-right font-mono text-xs font-semibold whitespace-nowrap ${
										entry.qtyChange > 0 ? 'text-success' : 'text-error'
									}`}
								>
									{entry.qtyChange > 0 ? `+${entry.qtyChange}` : entry.qtyChange}
									<span class="font-sans font-normal text-base-content/50"> {entry.unit}</span>
								</td>
								<td class="whitespace-nowrap text-xs text-base-content/70">{entry.actorName}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>
</section>
{/if}