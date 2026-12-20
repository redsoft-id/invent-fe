<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { canAccess, type RouteKey } from '#lib/auth/permissions.ts';
	import { readDb } from '#lib/services/storage.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Role } from '#lib/types/models.ts';

	let { onNavigate }: { onNavigate?: () => void } = $props();

	let confirmingReset = $state(false);

	interface NavItem {
		key: RouteKey;
		label: string;
		href: string;
		badge?: boolean;
	}

	interface NavSection {
		title: string;
		items: NavItem[];
	}

	const SECTIONS: NavSection[] = [
		{
			title: 'Master Data',
			items: [
				{ key: 'master.users', label: 'Users', href: '/master/users' },
				{ key: 'master.divisions', label: 'Divisions', href: '/master/divisions' },
				{ key: 'master.items', label: 'Items', href: '/master/items' }
			]
		},
		{
			title: 'Transactions',
			items: [
				{ key: 'tx.receive-stock', label: 'Receive Stock', href: '/transactions/receive-stock' },
				{ key: 'tx.send', label: 'Send', href: '/transactions/send' },
				{ key: 'tx.receive', label: 'Receive', href: '/transactions/receive', badge: true },
				{ key: 'tx.cancel-receive', label: 'Cancel Receive', href: '/transactions/cancel-receive' },
				{ key: 'tx.consume-stock', label: 'Consume Stock', href: '/transactions/consume-stock' }
			]
		},
		{
			title: 'Reports',
			items: [
				{ key: 'report.balance', label: 'Current Stock Balance', href: '/reports/stock-balance' },
				{ key: 'report.ledger', label: 'Stock Movement Ledger', href: '/reports/movement-ledger' }
			]
		}
	];

	const ROLE_LABEL: Record<Role, string> = {
		admin: 'Admin',
		central: 'Central Warehouse',
		staff: 'Division Staff'
	};

	const visibleSections = $derived.by(() => {
		const user = session.user;
		if (!user) return [];
		return SECTIONS.map((section) => ({
			...section,
			items: section.items.filter((item) => canAccess(user.role, item.key))
		})).filter((section) => section.items.length > 0);
	});

	const divisionName = $derived.by(() => {
		void session.dataVersion;
		const user = session.user;
		if (!user) return '';
		if (!user.divisionId) return 'All Divisions';
		const db = readDb();
		return db.divisions.find((d) => d.id === user.divisionId)?.name ?? 'Unassigned';
	});

	function isActive(href: string): boolean {
		const path = page.url.pathname;
		return path === href || path.startsWith(`${href}/`);
	}

	function handleResetClick(): void {
		if (!confirmingReset) {
			confirmingReset = true;
			return;
		}
		confirmingReset = false;
		session.resetDemo();
		toast.info('Demo data reset to initial seed.');
		onNavigate?.();
	}


	async function handleLogout(): Promise<void> {
		await session.logout();
		onNavigate?.();
		await goto('/');
	}
</script>

<aside class="flex min-h-full w-68 flex-col border-r border-base-300 bg-base-100">
	<!-- Brand -->
	<div class="flex items-center gap-3 border-b border-base-300 px-5 py-4">
		<div
			class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-content"
		>
			<svg
				class="h-5 w-5"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
				<path d="m3.3 7 8.7 5 8.7-5" />
				<path d="M12 22V12" />
			</svg>
		</div>
		<div class="min-w-0">
			<p class="truncate text-sm font-bold text-base-content">StockFlow</p>
			<p class="truncate text-xs text-base-content/55">{divisionName}</p>
		</div>
	</div>

	<!-- Navigation -->
	<nav class="flex-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
		<ul class="menu w-full gap-0.5 p-0">
			<li>
				<a
					href="/dashboard"
					class={isActive('/dashboard')
						? 'bg-primary/10 font-semibold text-primary'
						: 'text-base-content/80'}
					aria-current={isActive('/dashboard') ? 'page' : undefined}
					onclick={() => onNavigate?.()}
				>
					Dashboard
				</a>
			</li>
		</ul>

		{#each visibleSections as section (section.title)}
			<div class="mt-5">
				<p class="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-base-content/45 uppercase">
					{section.title}
				</p>
				<ul class="menu w-full gap-0.5 p-0">
					{#each section.items as item (item.key)}
						<li>
							<a
								href={item.href}
								class={`justify-between ${
									isActive(item.href)
										? 'bg-primary/10 font-semibold text-primary'
										: 'text-base-content/80'
								}`}
								aria-current={isActive(item.href) ? 'page' : undefined}
								onclick={() => onNavigate?.()}
							>
								<span>{item.label}</span>
								{#if item.badge && session.pendingReceiveCount > 0}
									<span class="badge badge-warning badge-sm font-semibold">
										{session.pendingReceiveCount}
									</span>
								{/if}
							</a>
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	</nav>

	<!-- User Card & Utility Controls -->
	{#if session.user}
		<div class="space-y-3 border-t border-base-300 bg-base-200/40 p-4">
			<div class="min-w-0">
				<p class="truncate text-sm font-semibold text-base-content">{session.user.name}</p>
				<p class="truncate text-xs text-base-content/60">
					{ROLE_LABEL[session.user.role]}
				</p>
			</div>

			<div class="flex flex-col gap-1.5">
				<div class="flex gap-1.5">
					<button
						type="button"
						class={`btn btn-xs flex-1 ${
							confirmingReset ? 'btn-warning' : 'btn-ghost border border-base-300'
						}`}
						onclick={handleResetClick}
					>
						{confirmingReset ? 'Confirm Reset?' : 'Reset Demo Data'}
					</button>
					{#if confirmingReset}
						<button
							type="button"
							class="btn btn-ghost btn-xs"
							onclick={() => (confirmingReset = false)}
						>
							Cancel
						</button>
					{/if}
				</div>

				<button
					type="button"
					class="btn btn-ghost btn-xs justify-start text-base-content/70 hover:text-error"
					onclick={handleLogout}
				>
					Sign Out
				</button>
			</div>
		</div>
	{/if}
</aside>