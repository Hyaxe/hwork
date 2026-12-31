<script lang="ts">
  import { onMount } from 'svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Pen from '@lucide/svelte/icons/signature'
  import Key from '@lucide/svelte/icons/key-round'
  import { Button, Select, Skeleton, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'

  import ProfileDialog from '$lib/git/ProfileDialog.svelte'
  import { describeAccount, repository, type Profile, type Repository } from '$lib/git/state.svelte'
  import Confirm from './Confirm.svelte'
  import Section from './Section.svelte'

  let repos = $state.raw<Repository[]>([])
  let loaded = $state(false)
  let editing = $state<{ type: Profile['type']; profile?: Profile } | null>(null)
  let removing = $state<Profile | null>(null)
  let profiles = $state.raw<Profile[]>([])
  const usedBy = (profile: Profile) => repos.filter((r) => r.choice[profile.type] === profile.id)
  const columns =
    'grid grid-cols-[minmax(0,1fr)_200px_200px] items-center gap-x-3 max-[1000px]:grid-cols-[minmax(0,1fr)_170px_170px]'

  async function read(repo: Repository) {
    const [data, identity] = await Promise.all([repo.api('profiles'), repo.api('identity')])
    repo.profiles = data.profiles
    repo.choice = data.choice
    repo.identity = identity
  }
  onMount(async () => {
    const found = await Promise.all(
      app.folders
        .map((folder) => repository(folder))
        .map((repo) =>
          read(repo).then(
            () => repo,
            () => null
          )
        )
    )
    repos = found.filter((r) => !!r)
    await loadProfiles().catch((error) => app.error(error))
    loaded = true
  })
  const loadProfiles = async () => {
    profiles = (await call<{ profiles: Profile[] }>('git', 'profiles')).profiles
  }
  const reload = () => Promise.all([loadProfiles(), ...repos.map(read)])

  async function save(payload: Record<string, unknown>) {
    const saved = await call('git', 'saveProfile', payload)
    if (saved === false) return false
    await reload()
  }
  async function remove(profile: Profile) {
    try {
      await call('git', 'removeProfile', { id: profile.id, type: profile.type, confirm: true })
      await reload()
    } catch (error) {
      app.error(error)
    }
  }
  async function choose(repo: Repository, type: Profile['type'], id: string) {
    try {
      await repo.api('choose', { type, id })
      await read(repo)
    } catch (error) {
      app.error(error)
    }
  }
</script>

{#snippet list(type: Profile['type'], none: string)}
  {@const Icon = type === 'author' ? Pen : Key}
  {#each profiles.filter((p) => p.type === type) as profile (profile.id)}
    {@const count = usedBy(profile).length}
    {@const name = type === 'author' ? profile.name : profile.label}
    <div animate:flip transition:slide class="group flex min-h-12 items-center gap-3 py-1.5">
      <Icon class="size-4 text-faint" />
      <div class="min-w-0 grow">
        <p class="truncate text-sm">{name}</p>
        <p class="truncate text-xs text-muted-foreground">
          {type === 'author'
            ? profile.email
            : describeAccount(profile) !== profile.label
              ? describeAccount(profile)
              : profile.kind === 'ssh'
                ? 'SSH key'
                : 'HTTPS'}
        </p>
      </div>
      <span
        class="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      >
        <Tip text="Edit"
          >{#snippet children({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="Edit {name}"
              onclick={() => (editing = { type, profile })}><Pencil /></Button
            >{/snippet}</Tip
        >
        <Tip text="Remove"
          >{#snippet children({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="Remove {name}"
              onclick={() => (removing = profile)}><Trash /></Button
            >{/snippet}</Tip
        >
      </span>
      <span class="w-20 shrink-0 text-right text-xs text-faint"
        >{count === 1 ? '1 project' : count ? count + ' projects' : 'Not used'}</span
      >
    </div>
  {:else}<p class="py-3.5 text-sm text-muted-foreground">{none}</p>{/each}
{/snippet}

{#if !loaded}
  {#each [1, 2, 3] as row (row)}<Skeleton class="mb-3 h-10 w-full" />{/each}
{:else}
  <div in:fade id="identities">
    <Section
      title="Commit as"
      text="The name and email written into each commit. It does not sign you in."
    >
      {#snippet actions()}<Button
          variant="ghost"
          size="sm"
          onclick={() => (editing = { type: 'author' })}><Plus />Add identity</Button
        >{/snippet}
      {@render list('author', 'Commits use the name and email from your Git configuration.')}
    </Section>
  </div>
  <div in:fade id="accounts">
    <Section
      title="Push and pull as"
      text="The account or SSH key that a Git server checks. It does not change the name in commits."
    >
      {#snippet actions()}<Button
          variant="ghost"
          size="sm"
          onclick={() => (editing = { type: 'account' })}><Plus />Add account</Button
        >{/snippet}
      {@render list('account', 'Git signs in the way it does in your terminal.')}
    </Section>
  </div>
  <div in:fade id="projects">
    <Section
      title="Projects"
      text="Choices apply inside hwork. Your global Git configuration stays as it is."
    >
      {#if repos.length}<div in:fade class="{columns} py-2 text-xs text-muted-foreground">
          <span>Project</span><span>Commit as</span><span>Push and pull as</span>
        </div>{:else}<p in:fade class="py-3.5 text-sm text-muted-foreground">
          None of your projects is a Git repository yet. Initialize Git from the Changes panel.
        </p>{/if}
      {#each repos as repo (repo.folder)}
        {@const project = app.projectName(repo.folder)}
        <div animate:flip transition:slide class="{columns} min-h-12 py-2">
          <div class="min-w-0">
            <p class="truncate text-sm" title={repo.folder}>{project}</p>
            <p class="truncate text-xs text-faint" title={repo.signer.email}>
              {repo.signer.email || 'No email set'}
            </p>
          </div>
          <Select
            aria-label="{project} commit as"
            class="w-full"
            value={repo.author?.id ?? ''}
            onChange={(id) => choose(repo, 'author', String(id))}
            options={[
              {
                value: '',
                label: repo.identity.name || 'Not set in Git',
                title: 'From your Git configuration'
              },
              ...profiles
                .filter((p) => p.type === 'author')
                .map((p) => ({ value: p.id, label: p.name!, title: p.email }))
            ]}
          />
          <Select
            aria-label="{project} push and pull as"
            class="w-full"
            value={repo.account?.id ?? ''}
            onChange={(id) => choose(repo, 'account', String(id))}
            options={[
              { value: '', label: "Git's own sign-in" },
              ...profiles
                .filter((p) => p.type === 'account')
                .map((p) => ({ value: p.id, label: p.label, title: describeAccount(p) }))
            ]}
          />
        </div>
      {/each}
    </Section>
  </div>
{/if}

{#if editing}<ProfileDialog
    type={editing.type}
    profile={editing.profile}
    {save}
    close={() => (editing = null)}
  />{/if}
{#if removing}
  {@const profile = removing}
  {@const count = usedBy(profile).length}
  <Confirm
    title="Remove {profile.type === 'author' ? profile.name : profile.label}?"
    text={(count
      ? (count === 1 ? 'One project goes' : count + ' projects go') +
        ' back to ' +
        (profile.type === 'author' ? 'the identity set in Git. ' : "Git's own sign-in. ")
      : '') +
      (profile.kind === 'ssh'
        ? 'The key file stays on this computer.'
        : 'Existing commits do not change.')}
    action="Remove"
    danger
    run={() => remove(profile)}
    close={() => (removing = null)}
  />
{/if}
