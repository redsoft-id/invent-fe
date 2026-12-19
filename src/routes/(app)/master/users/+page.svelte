<script lang="ts">
	import { canAccess } from '#lib/auth/permissions.ts';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import ConfirmModal from '#lib/components/ui/ConfirmModal.svelte';
	import {
		getDivisions,
		getUsers,
		saveUser,
		setUserActive
	} from '#lib/services/master.service.ts';
	import { session } from '#lib/state/session.svelte.ts';
	import { toast } from '#lib/state/toast.svelte.ts';
	import type { Division, Role, User } from '#lib/types/models.ts';

	const ROLE_META: Record<Role, { label: string; cls: string }> = {
		admin: { label: 'Admin', cls: 'badge-primary badge-soft' },
		central: { label: 'Central', cls: 'badge-info badge-soft' },
		staff: { label: 'Division Staff', cls: 'badge-neutral badge-soft' }
	};

	const allowed = $derived(session.user ? canAccess(session.user.role, 'master.users') : false);

	let users = $state<User[]>([]);
	let divisions = $state<Division[]>([]);
	let loading = $state(true);
	let search = $state('');
	let roleFilter = $state<'all' | Role>('all');
	let statusFilter = $state<'all' | 'active' | 'inactive'>('all');

	// Form modal state
	let formModal: HTMLDialogElement | undefined = $state();
	let editingId = $state<string | undefined>(undefined);
	let editingCurrentDivId = $state<string | null>(null);
	let formName = $state('');
	let formEmail = $state('');
	let formRole = $state<Role>('staff');
	let formDivisionId = $state('');
	let formError = $state('');
	let saving = $state(false);

	// Deactivate confirmation state
	let confirmOpen = $state(false);
	let targetUser = $state<User | null>(null);

	let requestSeq = 0;

	async function loadData(): Promise<void> {
		const seq = ++requestSeq;
		loading = true;
		try {
			const [userData, divisionData] = await Promise.all([getUsers(), getDivisions()]);
			if (seq === requestSeq) {
				users = userData;
				divisions = divisionData;
			}
		} catch (err) {
			if (seq === requestSeq) {
				toast.error(err instanceof Error ? err.message : 'Failed to load users.');
			}
		} finally {
			if (seq === requestSeq) loading = false;
		}
	}

	$effect(() => {
		void session.dataVersion;
		if (allowed) {
			void loadData();
		} else {
			loading = false;
		}
	});

	const divisionMap = $derived(new Map(divisions.map((d) => [d.id, d])));
	const centralDivision = $derived(divisions.find((d) => d.isCentral && d.isActive));
	const operationalDivisions = $derived(divisions.filter((d) => !d.isCentral));
	const editingSelf = $derived(editingId !== undefined && editingId === session.user?.id);

	const filteredRows = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return users.filter((user) => {
			if (roleFilter !== 'all' && user.role !== roleFilter) return false;
			if (statusFilter === 'active' && !user.isActive) return false;
			if (statusFilter === 'inactive' && user.isActive) return false;
			if (!q) return true;
			const divName = user.divisionId ? (divisionMap.get(user.divisionId)?.name ?? '') : '';
			return (
				user.name.toLowerCase().includes(q) ||
				user.email.toLowerCase().includes(q) ||
				divName.toLowerCase().includes(q)
			);
		});
	});

	function handleRoleChange(): void {
		if (formRole === 'admin') {
			formDivisionId = '';
		} else if (formRole === 'central') {
			formDivisionId = centralDivision?.id ?? '';
		} else if (formRole === 'staff') {
			const selected = divisionMap.get(formDivisionId);
			if (!selected || selected.isCentral) {
				const firstActive = operationalDivisions.find((d) => d.isActive);
				formDivisionId = firstActive?.id ?? '';
			}
		}
	}

	function openCreate(): void {
		editingId = undefined;
		editingCurrentDivId = null;
		formName = '';
		formEmail = '';
		formRole = 'staff';
		const firstActive = operationalDivisions.find((d) => d.isActive);
		formDivisionId = firstActive?.id ?? '';
		formError = '';
		formModal?.showModal();
	}

	function openEdit(user: User): void {
		editingId = user.id;
		editingCurrentDivId = user.divisionId;
		formName = user.name;
		formEmail = user.email;
		formRole = user.role;
		formDivisionId = user.divisionId ?? '';
		formError = '';
		formModal?.showModal();
	}

	async function handleSave(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!session.user) return;
		formError = '';
		saving = true;

		try {
			const saved = await saveUser(
				{
					id: editingId,
					name: formName,
					email: formEmail,
					role: formRole,
					divisionId: formRole === 'admin' ? null : formDivisionId || null
				},
				session.user
			);

			if (saved.id === session.user.id) {
				session.user = saved;
			}

			formModal?.close();
			toast.success(editingId ? `Updated ${saved.name}.` : `Created user ${saved.name}.`);
			session.notifyDataChanged();
		} catch (err) {
			formError = err instanceof Error ? err.message : 'Unable to save user.';
		} finally {
			saving = false;
		}
	}

	function promptToggleActive(user: User): void {
		if (!user.isActive) {
			void runToggleActive(user, true);
			return;
		}
		targetUser = user;
		confirmOpen = true;
	}

	async function runToggleActive(user: User, nextActive: boolean): Promise<void> {
		if (!session.user) return;
		try {
			await setUserActive(user.id, nextActive, session.user);
			toast.success(nextActive ? `Reactivated ${user.name}.` : `Deactivated ${user.name}.`);
			session.notifyDataChanged();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Unable to update user status.');
		}
	}
</script>

<svelte:head>
	<title>Users — StockFlow</title>
</svelte:head>

<PageHeader
	title="Users"
	subtitle="Admin-managed accounts. Each non-admin user belongs to one division."
>
	{#snippet actions()}
		{#if allowed}
			<button type="button" class="btn btn-primary btn-sm" onclick={openCreate}>
				+ Add User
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
			placeholder="Search name, email, or division..."
			bind:value={search}
		/>

		<div class="flex flex-wrap items-center gap-2">
			<select class="select select-sm w-36" aria-label="Filter by role" bind:value={roleFilter}>
				<option value="all">All roles</option>
				<option value="admin">Admin</option>
				<option value="central">Central</option>
				<option value="staff">Division Staff</option>
			</select>
			<select class="select select-sm w-32" aria-label="Filter by status" bind:value={statusFilter}>
				<option value="all">All statuses</option>
				<option value="active">Active</option>
				<option value="inactive">Inactive</option>
			</select>
			<span class="text-xs text-base-content/55 whitespace-nowrap">
				{filteredRows.length} of {users.length}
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
				No users match your current filter.
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="table table-zebra table-sm">
					<thead>
						<tr class="text-base-content/60">
							<th>Name</th>
							<th>Email</th>
							<th>Role</th>
							<th>Division</th>
							<th>Status</th>
							<th class="text-right">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#each filteredRows as user (user.id)}
							{@const div = user.divisionId ? divisionMap.get(user.divisionId) : null}
							{@const isSelf = user.id === session.user?.id}
							<tr class={!user.isActive ? 'opacity-65' : ''}>
								<td class="font-medium text-base-content">
									{user.name}
									{#if isSelf}
										<span class="badge badge-ghost badge-xs ml-1.5">You</span>
									{/if}
								</td>
								<td class="font-mono text-xs text-base-content/75">{user.email}</td>
								<td>
									<span class={`badge badge-sm whitespace-nowrap ${ROLE_META[user.role].cls}`}>
										{ROLE_META[user.role].label}
									</span>
								</td>
								<td class="text-xs whitespace-nowrap text-base-content/75">
									{#if user.role === 'admin'}
										All Divisions
									{:else if div}
										{div.name}
										{#if !div.isActive}
											<span class="text-error"> (inactive)</span>
										{/if}
									{:else}
										<span class="text-base-content/45">Unassigned</span>
									{/if}
								</td>
								<td>
									{#if user.isActive}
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
											onclick={() => openEdit(user)}
										>
											Edit
										</button>
										<button
											type="button"
											class={`btn btn-ghost btn-xs ${
												user.isActive ? 'text-error' : 'text-success'
											}`}
											disabled={isSelf}
											title={isSelf ? 'You cannot deactivate your own account' : undefined}
											onclick={() => promptToggleActive(user)}
										>
											{user.isActive ? 'Deactivate' : 'Activate'}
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
				{editingId ? 'Edit User' : 'Add User'}
			</h3>
			<p class="mt-0.5 text-xs text-base-content/60">
				Demo mode accepts any password on login using this email.
			</p>

			{#if formError}
				<div class="alert alert-error mt-4 py-2 text-sm" role="alert">
					<span>{formError}</span>
				</div>
			{/if}

			<form class="mt-4 space-y-3" onsubmit={handleSave}>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">Full Name</legend>
					<input
						type="text"
						class="input w-full"
						placeholder="Jane Rivera"
						bind:value={formName}
						required
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Email</legend>
					<input
						type="email"
						class="input w-full"
						placeholder="jane@stockflow.local"
						bind:value={formEmail}
						required
					/>
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Role</legend>
					<select
						class="select w-full"
						bind:value={formRole}
						disabled={editingSelf}
						onchange={handleRoleChange}
					>
						<option value="admin">Admin (Master Data &amp; all divisions)</option>
						<option value="central">Central (Receive Stock &amp; Send)</option>
						<option value="staff">Division Staff (Receive, Cancel, Consume)</option>
					</select>
					{#if editingSelf}
						<p class="label text-xs text-base-content/55">You cannot change your own role.</p>
					{/if}
				</fieldset>

				<fieldset class="fieldset">
					<legend class="fieldset-legend">Assigned Division</legend>
					{#if formRole === 'admin'}
						<input type="text" class="input w-full" value="All Divisions" disabled />
					{:else if formRole === 'central'}
						<input
							type="text"
							class="input w-full"
							value={centralDivision?.name ?? 'No active Central Warehouse'}
							disabled
						/>
					{:else}
						<select class="select w-full" bind:value={formDivisionId} required>
							<option value="" disabled>Select operational division...</option>
							{#each operationalDivisions as div (div.id)}
								<option
									value={div.id}
									disabled={!div.isActive && div.id !== editingCurrentDivId}
								>
									{div.name} ({div.code}){!div.isActive ? ' — inactive' : ''}
								</option>
							{/each}
						</select>
					{/if}
				</fieldset>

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
						{editingId ? 'Save Changes' : 'Create User'}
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
		title="Deactivate user?"
		message={targetUser
			? `${targetUser.name} (${targetUser.email}) will no longer be able to sign in until reactivated.`
			: ''}
		confirmLabel="Deactivate"
		variant="error"
		onConfirm={async () => {
			if (targetUser) await runToggleActive(targetUser, false);
		}}
	/>
{/if}