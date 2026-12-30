<script lang="ts">
	import { goto } from '$app/navigation';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Role } from '#lib/types/models.ts';

	let email = $state('');
	let password = $state('');
	let errorMessage = $state('');
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (submitting) return;
		errorMessage = '';
		submitting = true;

		try {
			const user = await session.loginByEmail(email, password);
			toast.success(`Signed in as ${user.name}.`);
			await goto('/dashboard');
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Unable to sign in.';
		} finally {
			submitting = false;
		}
	}

	async function handleDemoLogin(role: Role): Promise<void> {
		if (submitting) return;
		errorMessage = '';
		submitting = true;

		try {
			const user = await session.loginAsRole(role);
			toast.success(`Demo mode: ${user.name}`);
			await goto('/dashboard');
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Unable to start demo session.';
		} finally {
			submitting = false;
		}
	}

	const demoButtons: { role: Role; label: string; hint: string }[] = [
		{ role: 'admin', label: 'Admin', hint: 'Master Data & all divisions' },
		{ role: 'central', label: 'Central', hint: 'Receive Stock & Send' },
		{ role: 'staff', label: 'Division Staff', hint: 'Ops · 1 pending transfer' }
	];
</script>

<svelte:head>
	<title>StockFlow — Inventory System</title>
</svelte:head>

<div class="grid min-h-dvh bg-base-100 lg:h-dvh lg:grid-cols-2 lg:overflow-hidden">
	<!-- Left Panel: Calm Brand Showcase -->
	<section
		class="relative flex flex-col justify-between border-b border-base-300 bg-primary/5 p-8 sm:p-12 lg:border-r lg:border-b-0"
	>
		<!-- Brand Mark -->
		<div class="flex items-center gap-3">
			<div
				class="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-content shadow-sm"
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
			<div>
				<p class="text-lg font-bold tracking-tight text-base-content">StockFlow</p>
				<p class="text-xs text-base-content/60">Internal Inventory Control</p>
			</div>
		</div>

		<!-- Hero Copy + Minimal Flow Graphic -->
		<div class="my-8 max-w-lg space-y-6 lg:my-0">
			<div class="space-y-3">
				<h1 class="text-3xl leading-tight font-bold tracking-tight text-base-content sm:text-4xl">
					Track every item from dock to division.
				</h1>
				<p class="text-sm leading-relaxed text-base-content/70 sm:text-base">
					A calm, auditable workspace for incoming stock, in-transit transfers, division
					consumption, and live ledger balances.
				</p>
			</div>

			<!-- Subtle Flow Visual -->
			<div class="rounded-2xl border border-base-300 bg-base-100 p-5 shadow-xs">
				<div class="grid grid-cols-3 items-center gap-2 text-center">
					<div class="rounded-xl bg-info/10 px-2 py-3">
						<p class="text-xs font-semibold text-info">Central</p>
						<p class="mt-0.5 text-[11px] text-base-content/60">Receive &amp; Send</p>
					</div>
					<div class="flex flex-col items-center gap-1">
						<span class="badge badge-warning badge-soft badge-sm whitespace-nowrap">In-Transit</span>
						<svg
							class="h-4 w-full text-base-content/35"
							viewBox="0 0 80 12"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							aria-hidden="true"
						>
							<path d="M2 6h72" stroke-dasharray="4 4" />
							<path d="m70 2 5 4-5 4" />
						</svg>
					</div>
					<div class="rounded-xl bg-success/10 px-2 py-3">
						<p class="text-xs font-semibold text-success">Division</p>
						<p class="mt-0.5 text-[11px] text-base-content/60">Accept or Reject</p>
					</div>
				</div>
			</div>

			<!-- 3 Key Feature Pills -->
			<div class="flex flex-wrap gap-2">
				<span class="badge badge-outline border-base-300 bg-base-100 px-3 py-3 text-xs font-medium">
					In-Transit Transfers
				</span>
				<span class="badge badge-outline border-base-300 bg-base-100 px-3 py-3 text-xs font-medium">
					Multi-Item Documents
				</span>
				<span class="badge badge-outline border-base-300 bg-base-100 px-3 py-3 text-xs font-medium">
					Live Stock Ledger
				</span>
			</div>
		</div>

		<p class="text-xs text-base-content/50">
			Mock demo mode · Data persists locally in your browser
		</p>
	</section>

	<!-- Right Panel: Login Card + Quick Demo Switcher -->
	<main class="flex items-center justify-center overflow-y-auto p-6 sm:p-10">
		<div class="w-full max-w-md space-y-6">
			{#if session.user}
				<div class="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
					<span class="truncate text-base-content/80">
						Signed in as <strong class="text-base-content">{session.user.name}</strong>
					</span>
					<a href="/dashboard" class="btn btn-primary btn-xs">Open Dashboard</a>
				</div>
			{/if}

			<div class="space-y-1">
				<h2 class="text-2xl font-bold tracking-tight text-base-content">Sign in</h2>
				<p class="text-sm text-base-content/65">
					Use an account email and password <span class="font-mono">123456</span>.
				</p>
			</div>

			{#if errorMessage}
				<div class="alert alert-error py-2.5 text-sm" role="alert">
					<span>{errorMessage}</span>
				</div>
			{/if}

			<form class="space-y-4" onsubmit={handleSubmit}>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Email</legend>
					<input
						type="email"
						class="input w-full"
						placeholder="admin@stockflow.local"
						autocomplete="email"
						bind:value={email}
						disabled={submitting}
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Password</legend>
					<input
						type="password"
						class="input w-full"
						placeholder="123456"
						autocomplete="current-password"
						bind:value={password}
						disabled={submitting}
						required
					/>
				</fieldset>

				<button type="submit" class="btn btn-primary w-full" disabled={submitting}>
					{#if submitting}
						<span class="loading loading-spinner loading-xs"></span>
					{/if}
					Sign In
				</button>
			</form>

			<div class="divider text-xs text-base-content/50">Quick demo access</div>

			<div class="grid gap-2.5">
				{#each demoButtons as demo (demo.role)}
					<button
						type="button"
						class="btn btn-outline h-auto justify-between border-base-300 bg-base-100 px-4 py-3 text-left font-normal hover:border-primary/40 hover:bg-primary/5 hover:text-base-content"
						disabled={submitting}
						onclick={() => handleDemoLogin(demo.role)}
					>
						<span>
							<span class="block text-sm font-semibold text-base-content">
								Demo as {demo.label}
							</span>
							<span class="block text-xs text-base-content/60">{demo.hint}</span>
						</span>
						<span class="text-xs font-medium text-primary">Enter →</span>
					</button>
				{/each}
			</div>
		</div>
	</main>
</div>