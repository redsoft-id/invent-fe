<script lang="ts">
	import { tick } from 'svelte';
	import type { DocumentLine, Item } from '#lib/types/models.ts';

	let {
		lines = $bindable<DocumentLine[]>([]),
		items,
		mode,
		availableByItemId = {},
		disabled = false
	}: {
		lines?: DocumentLine[];
		items: Item[];
		mode: 'add' | 'deduct';
		availableByItemId?: Record<string, number>;
		disabled?: boolean;
	} = $props();

	let itemSearch = $state('');
	let selectedItemId = $state('');
	let addQty = $state<number>(1);
	let addError = $state('');
	let highlightedItemId = $state<string | null>(null);

	// Non-$state map for imperative DOM focus calls
	const qtyInputs: Record<string, HTMLInputElement | undefined> = {};
	let highlightTimer: ReturnType<typeof setTimeout> | undefined;

	const activeItems = $derived(
		items
			.filter((item) => item.isActive)
			.sort((a, b) => a.name.localeCompare(b.name))
	);

	const itemMap = $derived(new Map(items.map((item) => [item.id, item])));
	const existingIds = $derived(new Set(lines.map((line) => line.itemId)));

	const filteredItems = $derived.by(() => {
		const q = itemSearch.trim().toLowerCase();
		if (!q) return activeItems;
		return activeItems.filter(
			(item) =>
				item.sku.toLowerCase().includes(q) ||
				item.name.toLowerCase().includes(q) ||
				item.unit.toLowerCase().includes(q)
		);
	});

	const totalUnits = $derived(
		Number(
			lines
				.reduce((sum, line) => sum + (Number.isFinite(line.qty) && line.qty > 0 ? line.qty : 0), 0)
				.toFixed(4)
		)
	);

	function roundQty(value: number): number {
		return Number(value.toFixed(4));
	}

	function handleSearchInput(): void {
		addError = '';
		if (selectedItemId && !filteredItems.some((item) => item.id === selectedItemId)) {
			selectedItemId = '';
		}
	}

	function flashAndFocusRow(itemId: string): void {
		highlightedItemId = itemId;
		if (highlightTimer) clearTimeout(highlightTimer);
		highlightTimer = setTimeout(() => {
			if (highlightedItemId === itemId) highlightedItemId = null;
		}, 1500);

		void tick().then(() => {
			const input = qtyInputs[itemId];
			input?.focus();
			input?.select();
		});
	}

	function handleAddLine(): void {
		addError = '';
		if (!selectedItemId) {
			addError = 'Select an item first.';
			return;
		}
		if (!Number.isFinite(addQty) || addQty <= 0) {
			addError = 'Quantity must be greater than 0.';
			return;
		}

		const item = itemMap.get(selectedItemId);
		if (!item || !item.isActive) {
			addError = 'Selected item is unavailable or inactive.';
			return;
		}

		const existing = lines.find((line) => line.itemId === selectedItemId);
		if (existing) {
			existing.qty = roundQty(existing.qty + addQty);
			const idToFocus = existing.itemId;
			selectedItemId = '';
			itemSearch = '';
			addQty = 1;
			flashAndFocusRow(idToFocus);
			return;
		}

		lines = [...lines, { itemId: selectedItemId, qty: roundQty(addQty) }];
		selectedItemId = '';
		itemSearch = '';
		addQty = 1;
	}

	function handleAddKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter') {
			event.preventDefault();
			handleAddLine();
		}
	}

	function removeLine(itemId: string): void {
		delete qtyInputs[itemId];
		lines = lines.filter((line) => line.itemId !== itemId);
	}

	function getRowError(line: DocumentLine): string | null {
		if (!Number.isFinite(line.qty) || line.qty <= 0) {
			return 'Enter a quantity greater than 0.';
		}
		if (mode === 'deduct') {
			const available = availableByItemId[line.itemId] ?? 0;
			if (line.qty > available) {
				return `Exceeds available stock (${available}).`;
			}
		}
		return null;
	}

	$effect(() => {
		return () => {
			if (highlightTimer) clearTimeout(highlightTimer);
		};
	});
</script>

<div class="space-y-4">
	<!-- Add Item Picker Bar -->
	<div class="rounded-xl border border-base-300 bg-base-200/40 p-4">
		<div class="grid gap-3 md:grid-cols-12 md:items-end">
			<fieldset class="fieldset md:col-span-3">
				<legend class="fieldset-legend text-xs">Filter item</legend>
				<input
					type="search"
					class="input input-sm w-full bg-base-100"
					placeholder="SKU or name..."
					bind:value={itemSearch}
					oninput={handleSearchInput}
					onkeydown={handleAddKeydown}
					{disabled}
				/>
			</fieldset>

			<fieldset class="fieldset md:col-span-5">
				<legend class="fieldset-legend text-xs">Active item</legend>
				<select
					class="select select-sm w-full bg-base-100"
					bind:value={selectedItemId}
					onchange={() => (addError = '')}
					{disabled}
				>
					<option value="">
						{filteredItems.length === 0 ? 'No matching active items' : 'Choose an item...'}
					</option>
					{#each filteredItems as item (item.id)}
						{@const available = availableByItemId[item.id] ?? 0}
						{@const alreadyAdded = existingIds.has(item.id)}
						<option value={item.id}>
							{item.sku} — {item.name}
							{mode === 'deduct' ? `(${available} ${item.unit} avail)` : `(${item.unit})`}
							{alreadyAdded ? ' · added' : ''}
						</option>
					{/each}
				</select>
			</fieldset>

			<fieldset class="fieldset md:col-span-2">
				<legend class="fieldset-legend text-xs">Qty</legend>
				<input
					type="number"
					class="input input-sm w-full bg-base-100 font-mono"
					min="0.01"
					step="any"
					bind:value={addQty}
					onkeydown={handleAddKeydown}
					{disabled}
				/>
			</fieldset>

			<div class="md:col-span-2">
				<button
					type="button"
					class="btn btn-outline btn-primary btn-sm w-full"
					onclick={handleAddLine}
					{disabled}
				>
					+ Add Line
				</button>
			</div>
		</div>

		{#if addError}
			<p class="mt-2 text-xs font-medium text-error" role="alert">{addError}</p>
		{:else}
			<p class="mt-2 text-[11px] text-base-content/55">
				Picking an item that is already in the table increments its existing row. Inactive items are hidden.
			</p>
		{/if}
	</div>

	<!-- Line Items Table -->
	{#if lines.length === 0}
		<div
			class="rounded-xl border border-dashed border-base-300 bg-base-100 px-6 py-10 text-center text-sm text-base-content/55"
		>
			No items added yet. Choose an item above to start this document.
		</div>
	{:else}
		<div class="overflow-x-auto rounded-xl border border-base-300 bg-base-100">
			<table class="table table-sm">
				<thead>
					<tr class="text-base-content/60">
						<th>Item</th>
						<th>Unit</th>
						{#if mode === 'deduct'}
							<th class="text-right">Available</th>
						{/if}
						<th class="w-44 text-right">Quantity</th>
						{#if mode === 'add'}
							<th>Line note</th>
						{/if}
						<th class="w-20 text-right">Action</th>
					</tr>
				</thead>
				<tbody>
					{#each lines as line (line.itemId)}
						{@const item = itemMap.get(line.itemId)}
						{@const available = availableByItemId[line.itemId] ?? 0}
						{@const rowError = getRowError(line)}
						{@const highlighted = highlightedItemId === line.itemId}
						<tr
							class={`transition-colors duration-300 ${
								highlighted ? 'bg-primary/10' : rowError ? 'bg-error/5' : ''
							}`}
						>
							<td>
								<div class="font-medium text-base-content">
									{item?.name ?? line.itemId}
								</div>
								{#if item}
									<div class="font-mono text-[11px] text-base-content/50">{item.sku}</div>
								{/if}
							</td>
							<td class="text-xs text-base-content/70 whitespace-nowrap">
								{item?.unit ?? '-'}
							</td>
							{#if mode === 'deduct'}
								<td
									class={`text-right font-mono text-xs whitespace-nowrap ${
										available <= 0 ? 'font-semibold text-error' : 'text-base-content/75'
									}`}
								>
									{available}
								</td>
							{/if}
							<td class="text-right align-top">
								<input
									bind:this={qtyInputs[line.itemId]}
									type="number"
									class={`input input-sm w-32 text-right font-mono ${
										rowError ? 'input-error' : ''
									}`}
									min="0.01"
									step="any"
									aria-label={`Quantity for ${item?.name ?? line.itemId}`}
									bind:value={line.qty}
									{disabled}
								/>
								{#if rowError}
									<p class="mt-1 text-[11px] font-medium text-error">{rowError}</p>
								{/if}
							</td>
							{#if mode === 'add'}
								<td>
									<input
										type="text"
										class="input input-sm w-full"
										placeholder="Optional item note"
										aria-label={`Note for ${item?.name ?? line.itemId}`}
										bind:value={line.notes}
										{disabled}
									/>
								</td>
							{/if}
							<td class="text-right">
								<button
									type="button"
									class="btn btn-ghost btn-xs text-error"
									onclick={() => removeLine(line.itemId)}
									{disabled}
								>
									Remove
								</button>
							</td>
						</tr>
					{/each}
				</tbody>
				<tfoot>
					<tr class="bg-base-200/40 text-xs font-semibold text-base-content/75">
						<td colspan={mode === 'deduct' ? 3 : 2}>
							{lines.length} item line{lines.length === 1 ? '' : 's'}
						</td>
						<td class="text-right font-mono">{totalUnits} total units</td>
						{#if mode === 'add'}
							<td></td>
						{/if}
						<td></td>
					</tr>
				</tfoot>
			</table>
		</div>
	{/if}
</div>