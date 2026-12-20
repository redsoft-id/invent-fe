<script lang="ts">
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import Sidebar from '#lib/components/layout/Sidebar.svelte';
	import { session } from '#lib/state/session.svelte.ts';

	let { children }: { children: Snippet } = $props();

	let drawerOpen = $state(false);

	// Hydrate synchronously because ssr = false inside (app)
	void session.hydrate();

	$effect(() => {
		if (session.hydrated && !session.user) {
			void goto('/', { replaceState: true });
		}
	});
</script>

{#if session.hydrated && session.user}
	<div class="drawer min-h-dvh bg-base-200/40 lg:drawer-open">
		<input
			id="app-drawer"
			type="checkbox"
			class="drawer-toggle"
			bind:checked={drawerOpen}
		/>

		<div class="drawer-content flex min-h-dvh flex-col">
			<!-- Mobile Navbar -->
			<header class="navbar border-b border-base-300 bg-base-100 lg:hidden">
				<div class="flex-none">
					<label for="app-drawer" class="btn btn-ghost btn-square" aria-label="Open menu">
						<svg
							class="h-5 w-5"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							aria-hidden="true"
						>
							<path d="M4 6h16M4 12h16M4 18h16" />
						</svg>
					</label>
				</div>
				<div class="flex-1 px-2">
					<span class="text-base font-bold text-base-content">StockFlow</span>
				</div>
				{#if session.pendingReceiveCount > 0}
					<div class="flex-none pr-1">
						<a href="/transactions/receive" class="badge badge-warning badge-soft font-semibold">
							{session.pendingReceiveCount} pending
						</a>
					</div>
				{/if}
			</header>

			<!-- Page Content -->
			<main class="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
				{@render children()}
			</main>
		</div>

		<div class="drawer-side z-40">
			<label for="app-drawer" class="drawer-overlay" aria-label="Close menu"></label>
			<Sidebar onNavigate={() => (drawerOpen = false)} />
		</div>
	</div>
{:else}
	<div class="flex min-h-dvh items-center justify-center bg-base-200/40">
		<span class="loading loading-spinner loading-md text-primary" aria-label="Redirecting"></span>
	</div>
{/if}