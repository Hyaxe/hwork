<script lang="ts">
  import type { Snippet } from 'svelte'
  import Check from '@lucide/svelte/icons/check'
  import Plus from '@lucide/svelte/icons/plus'
  import { Button, Popover } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import ProfileDialog from './ProfileDialog.svelte'
  import { describeAccount, type Profile, type Repository } from './state.svelte'

  let {
    repo,
    trigger,
    align = 'start'
  }: {
    repo: Repository
    trigger: Snippet<[{ props: Record<string, unknown> }]>
    align?: 'start' | 'end'
  } = $props()
  let open = $state(false)
  let adding = $state<Profile['type'] | null>(null)
</script>

{#snippet row(type: Profile['type'], id: string, title: string, detail: string)}
  {@const active = (repo.choice[type] ?? '') === id}
  <button
    role="radio"
    aria-checked={active}
    class="flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-accent"
    disabled={!!repo.busy}
    onclick={() => !active && repo.choose(type, id)}
  >
    <span class="min-w-0 grow">
      <span class="block truncate">{title}</span>
      {#if detail}<span transition:fade class="block truncate text-xs text-muted-foreground"
          >{detail}</span
        >{/if}
    </span>
    {#if active}<Check class="size-4 text-foreground" />{/if}
  </button>
{/snippet}

{#snippet group(type: Profile['type'], title: string, text: string)}
  <div role="radiogroup" aria-label={title} class="p-1">
    <div class="flex items-start gap-2 px-2 pt-1.5 pb-1">
      <div class="min-w-0 grow">
        <p class="text-sm font-medium">{title}</p>
        <p class="text-xs text-muted-foreground">{text}</p>
      </div>
      <Button variant="ghost" size="xs" onclick={() => ((adding = type), (open = false))}
        ><Plus />Add</Button
      >
    </div>
    {#if type === 'author'}
      {@render row(
        'author',
        '',
        repo.identity.name || 'No name set in Git',
        repo.identity.email || 'Add an identity before you commit'
      )}
    {:else}
      {@render row('account', '', "Git's own sign-in", 'Whatever Git uses in your terminal')}
    {/if}
    {#each repo.profiles.filter((p) => p.type === type) as profile (profile.id)}
      {@render row(
        type,
        profile.id,
        type === 'author' ? profile.name! : profile.label,
        type === 'author' ? profile.email! : describeAccount(profile)
      )}
    {/each}
  </div>
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger>{#snippet child({ props })}{@render trigger({ props })}{/snippet}</Popover.Trigger>
  <Popover.Content
    {align}
    class="max-h-(--bits-popover-content-available-height) w-80 overflow-y-auto p-0"
  >
    {@render group('author', 'Commit as', 'The name and email in each commit')}
    <div class="border-t"></div>
    {@render group('account', 'Push and pull as', 'The account Git signs in with')}
    <div class="border-t p-1">
      <button
        class="flex h-8 w-full items-center rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        onclick={() => ((open = false), (app.settingsPage = 'git'))}>Manage for all projects</button
      >
    </div>
  </Popover.Content>
</Popover.Root>

{#if adding}
  <ProfileDialog
    type={adding}
    close={() => (adding = null)}
    save={async (payload) => {
      const saved = await repo.api('saveProfile', payload)
      if (saved !== false) await repo.loadRefs()
      return saved
    }}
  />
{/if}
