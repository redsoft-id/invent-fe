<script lang="ts">
	import type { Snippet } from 'svelte';
	import StatusBadge from '#lib/components/inventory/StatusBadge.svelte';
	import type { Division, InventoryDocument, Item } from '#lib/types/models.ts';

	let {
		doc,
		divisions,
		items,
		actions
	}: {
		doc: InventoryDocument;
		divisions: Division[];
		items: Item[];
		actions?: Snippet;
	} = $props();

	const divisionMap = $derived(new Map(divisions.map((d) => [d.id, d])));
	const itemMap = $derived(new Map(items.map((i) => [i.id, i])));

	const routeText = $derived.by(() => {
		const fromName = doc.fromDivisionId
			? (divisionMap.get(doc.fromDivisionId)?.name ?? doc.fromDivisionId)
			: 'External Supplier';
		const toName = doc.toDivisionId
			? (divisionMap.get(doc.toDivisionId)?.name ?? doc.toDivisionId)
			: 'Internal Usage';

		if (doc.type === 'CONSUME') return `${fromName} → Consumed`;
		return `${fromName} → ${toName}`;
	});

	const totalUnits = $derived(
		Number(doc.lines.reduce((sum, line) => sum + line.qty, 0).toFixed(4))
	);
</script>

<article class="card border border-base-300 bg-base-100 shadow-xs">
	<div class="card-body gap-4 p-5">
		<!-- Header -->
		<div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
			<div class="space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<span class="font-mono text-base font-bold text-base-content">{doc.refNo}</span>
					<StatusBadge status={doc.status} />
				</div>
				<p class="text-sm font-medium text-base-content/80">{routeText}</p>
			</div>

			<div class="text-xs text-base-content/60 sm:text-right">
				<p>Date: <span class="font-medium text-base-content/80">{doc.date}</span></p>
				<p>By: <span class="font-medium text-base-content/80">{doc.createdBy}</span></p>
			</div>
		</div>

		{#if doc.note}
			<p class="rounded-lg bg-base-200/60 px-3 py-2 text-xs text-base-content/75">
				<span class="font-semibold text-base-content/80">Note:</span>
				{doc.note}
			</p>
		{/if}

		{#if doc.cancelReason}
			<p class="rounded-lg border border-error/25 bg-error/10 px-3 py-2 text-xs text-base-content">
				<span class="font-semibold text-error">Rejection reason:</span>
				{doc.cancelReason}
			</p>
		{/if}

		<!-- Line-Item Breakdown -->
		<div class="overflow-x-auto rounded-lg border border-base-300">
			<table class="table table-zebra table-xs">
				<thead>
					<tr class="text-base-content/60">
						<th>SKU</th>
						<th>Item</th>
						<th class="text-right">Qty</th>
						<th>Unit</th>
					</tr>
				</thead>
				<tbody>
					{#each doc.lines as line (line.itemId)}
						{@const item = itemMap.get(line.itemId)}
						<tr>
							<td class="font-mono text-[11px] whitespace-nowrap text-base-content/75">
								{item?.sku ?? '-'}
							</td>
							<td class="font-medium text-base-content">
								{item?.name ?? line.itemId}
								{#if item && !item.isActive}
									<span class="ml-1 text-[11px] font-normal text-base-content/45">(inactive)</span>
								{/if}
							</td>
							<td class="text-right font-mono font-semibold whitespace-nowrap">{line.qty}</td>
							<td class="text-base-content/70 whitespace-nowrap">{item?.unit ?? '-'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<!-- Footer -->
		<div class="flex flex-col gap-3 border-t border-base-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
			<div class="text-xs text-base-content/60">
				<span class="font-medium text-base-content/80">
					{doc.lines.length} item line{doc.lines.length === 1 ? '' : 's'} · {totalUnits} total units
				</span>
				{#if doc.resolvedBy}
					<span class="ml-2">
						· {doc.status === 'CANCELLED' ? 'Rejected' : 'Received'} by {doc.resolvedBy}
					</span>
				{/if}
			</div>

			{#if actions}
				<div class="flex flex-wrap items-center gap-2">
					{@render actions()}
				</div>
			{/if}
		</div>
	</div>
</article>