<script lang="ts">
	import StatusBadge from '#lib/components/inventory/StatusBadge.svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import { computeAllBalances, readDb } from '#lib/services/storage.ts';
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

	const snapshot = $derived.by(() => {
		void session.dataVersion;
		return readDb();
	});

	const balances = $derived(computeAllBalances(snapshot));
	const divisionMap = $derived(new Map(snapshot.divisions.map((d) => [d.id, d])));
	const itemMap = $derived(new Map(snapshot.items.map((i) => [i.id, i])));

	const centralDivision = $derived(snapshot.divisions.find((d) => d.isCentral && d.isActive));

	const currentDivisionName = $derived.by(() => {
		const user = session.user;
		if (!user?.divisionId) return 'All divisions';
		return divisionMap.get(user.divisionId)?.name ?? 'Your division';
	});

	const statCards = $derived.by<StatCard[]>(() => {
		const user = session.user;
		if (!user) return [];

		if (user.role === 'admin') {
			const activeItems = snapshot.items.filter((i) => i.isActive);
			const activeDivisions = snapshot.divisions.filter((d) => d.isActive);
			const inTransitDocs = snapshot.documents.filter(
				(d) => d.type === 'TRANSFER' && d.status === 'PENDING'
			);

			const totalByItem = new Map<string, number>();
			for (const row of balances) {
				totalByItem.set(row.itemId, (totalByItem.get(row.itemId) ?? 0) + row.onHand);
			}
			const zeroBalanceCount = activeItems.filter((i) => (totalByItem.get(i.id) ?? 0) <= 0).length;

			return [
				{
					label: 'Active Items',
					value: activeItems.length,
					desc: `${snapshot.items.length - activeItems.length} inactive hidden in forms`
				},
				{
					label: 'Active Divisions',
					value: activeDivisions.length,
					desc: 'Includes Central Warehouse'
				},
				{
					label: 'In-Transit Transfers',
					value: inTransitDocs.length,
					desc: 'Awaiting division confirmation',
					tone: inTransitDocs.length > 0 ? 'warning' : 'default'
				},
				{
					label: 'Zero-Balance Items',
					value: zeroBalanceCount,
					desc: 'Active items at 0 total stock',
					tone: zeroBalanceCount > 0 ? 'error' : 'success'
				}
			];
		}

		if (user.role === 'central') {
			const centralRows = centralDivision
				? balances.filter((r) => r.divisionId === centralDivision.id)
				: [];
			const totalUnitsOnHand = centralRows.reduce((sum, r) => sum + r.onHand, 0);
			const unitsInTransit = centralRows.reduce((sum, r) => sum + r.inTransitOut, 0);
			const pendingDocs = snapshot.documents.filter(
				(d) => d.type === 'TRANSFER' && d.status === 'PENDING'
			).length;
			const receiptDocs = snapshot.documents.filter((d) => d.type === 'RECEIVE_STOCK').length;

			return [
				{
					label: 'Units On-Hand',
					value: totalUnitsOnHand,
					desc: 'Available in Central Warehouse'
				},
				{
					label: 'In-Transit Shipments',
					value: pendingDocs,
					desc: 'Sent, awaiting acceptance',
					tone: pendingDocs > 0 ? 'warning' : 'default'
				},
				{
					label: 'Units In-Transit',
					value: unitsInTransit,
					desc: 'Deducted from Central balance'
				},
				{
					label: 'Supplier Receipts',
					value: receiptDocs,
					desc: 'Completed Receive Stock docs'
				}
			];
		}

		// Division Staff
		const divRows = user.divisionId
			? balances.filter((r) => r.divisionId === user.divisionId)
			: [];
		const skusInStock = divRows.filter((r) => r.onHand > 0).length;
		const totalUnits = divRows.reduce((sum, r) => sum + r.onHand, 0);
		const consumeDocs = snapshot.documents.filter(
			(d) => d.type === 'CONSUME' && d.fromDivisionId === user.divisionId
		).length;

		return [
			{
				label: 'Pending Receive',
				value: session.pendingReceiveCount,
				desc: 'Incoming deliveries to review',
				tone: session.pendingReceiveCount > 0 ? 'warning' : 'default'
			},
			{
				label: 'Items in Stock',
				value: skusInStock,
				desc: 'Unique SKUs with stock > 0'
			},
			{
				label: 'Units On-Hand',
				value: totalUnits,
				desc: `Available in ${currentDivisionName}`
			},
			{
				label: 'Consumption Docs',
				value: consumeDocs,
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

	const recentMovements = $derived.by(() => {
		const user = session.user;
		if (!user) return [];

		const scopeDivisionId =
			user.role === 'staff'
				? user.divisionId
				: user.role === 'central'
					? (centralDivision?.id ?? user.divisionId)
					: null;

		const filtered = scopeDivisionId
			? snapshot.ledger.filter((entry) => entry.divisionId === scopeDivisionId)
			: snapshot.ledger;

		// Newest date first; preserve latest appended order on ties
		return [...filtered]
			.reverse()
			.sort((a, b) => b.date.localeCompare(a.date))
			.slice(0, 5);
	});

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

{#if session.user?.role === 'staff' && session.pendingReceiveCount > 0}
	<div class="alert alert-warning mb-6 border border-warning/30 bg-warning/10 text-base-content">
		<span class="text-sm">
			You have <strong>{session.pendingReceiveCount}</strong> incoming transfer{session.pendingReceiveCount === 1 ? '' : 's'} waiting for acceptance or rejection.
		</span>
		<a href="/transactions/receive" class="btn btn-sm btn-warning">Open Receive Queue</a>
	</div>
{/if}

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
							{@const item = itemMap.get(entry.itemId)}
							{@const div = divisionMap.get(entry.divisionId)}
							<tr>
								<td class="whitespace-nowrap text-xs text-base-content/75">{entry.date}</td>
								<td class="font-mono text-xs font-medium whitespace-nowrap">{entry.refNo}</td>
								<td><StatusBadge movement={entry.movementType} /></td>
								<td>
									<div class="font-medium text-base-content">{item?.name ?? entry.itemId}</div>
									{#if item}
										<div class="text-[11px] text-base-content/50">{item.sku}</div>
									{/if}
								</td>
								<td class="whitespace-nowrap text-xs text-base-content/75">
									{div?.name ?? entry.divisionId}
								</td>
								<td
									class={`text-right font-mono text-xs font-semibold whitespace-nowrap ${
										entry.qtyChange > 0 ? 'text-success' : 'text-error'
									}`}
								>
									{entry.qtyChange > 0 ? `+${entry.qtyChange}` : entry.qtyChange}
									{#if item}
										<span class="font-sans font-normal text-base-content/50"> {item.unit}</span>
									{/if}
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