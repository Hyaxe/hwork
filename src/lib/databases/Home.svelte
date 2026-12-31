<script lang="ts">
  import Database from '@lucide/svelte/icons/database'
  import Code from '@lucide/svelte/icons/square-terminal'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import History from '@lucide/svelte/icons/history'
  import { Button, Empty, Kbd, Spinner } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { age } from '$lib/app/format'
  import EngineIcon from './EngineIcon.svelte'
  import Environment from './Production.svelte'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { databases } from './state.svelte'

  $effect(() => {
    for (const profile of databases.profiles)
      if (!databases.libraries[profile.id]) void databases.loadLibrary(profile.id)
  })
  const recent = $derived(
    databases.profiles
      .flatMap((profile) =>
        (databases.libraries[profile.id] ?? []).map((entry) => ({ profile, entry }))
      )
      .sort((a, b) => b.entry.time - a.entry.time)
      .slice(0, 7)
  )
</script>

{#if databases.failure}
  <Empty icon={Database} title="Connections could not be loaded" text={databases.failure}>
    <Button size="sm" onclick={() => databases.refresh()}>Try again</Button>
  </Empty>
{:else if !databases.loaded}
  <div in:fade class="m-auto"><Spinner class="size-5" /></div>
{:else if !databases.profiles.length}
  <Empty
    icon={Database}
    title="Connect your first database"
    text="Open SQLite or DuckDB files, or connect to PostgreSQL, MySQL, MariaDB, SQL Server or Firebird."
  >
    <Button size="sm" onclick={() => (databases.dialog = { kind: 'connection' })}>New connection</Button
    >
    <Button size="sm" variant="outline" onclick={() => databases.addScratch()}
      >Try an empty SQLite database</Button
    >
  </Empty>
{:else}
  <div in:fade class="flex h-full overflow-y-auto">
    <div class="m-auto flex w-full max-w-[520px] flex-col gap-7 px-6 py-10">
      <section>
        <h2 class="mb-1 px-2 text-xs font-medium text-muted-foreground">New query on</h2>
        {#each databases.profiles.slice(0, 8) as profile (profile.id)}
          <button
            animate:flip
            transition:slide
            class="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2 text-left text-sm text-secondary-foreground hover:bg-accent hover:text-foreground"
            onclick={() => databases.newQuery(profile.id)}
            ><EngineIcon engine={profile.engine} class="size-4 text-muted-foreground" /><span
              class="truncate">{profile.name}</span
            ><Environment environment={profile.environment} all /><span
              class="ml-auto truncate text-xs text-faint">{databases.label(profile)}</span
            ></button
          >
        {/each}
      </section>
      {#if recent.length}
        <section transition:fade>
          <h2 class="mb-1 px-2 text-xs font-medium text-muted-foreground">Pick up again</h2>
          {#each recent as { profile, entry } (entry.id)}
            <button
              animate:flip
              transition:slide
              class="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2 text-left text-sm text-secondary-foreground hover:bg-accent hover:text-foreground"
              title={entry.sql}
              onclick={() => databases.openEntry(profile.id, entry)}
              >{#if entry.title}<Bookmark class="size-4 text-muted-foreground" /><span
                  in:fade
                  class="truncate">{entry.title}</span
                >{:else}<History class="size-4 text-muted-foreground" /><span
                  in:fade
                  class="truncate font-mono font-[350] text-xs">{entry.sql.replace(/\s+/g, ' ')}</span
                >{/if}<span class="ml-auto shrink-0 text-xs text-faint"
                >{profile.name} · {age(entry.time, app.now)}</span
              ></button
            >
          {/each}
        </section>
      {/if}
      <p class="flex items-center gap-2 px-2 text-xs text-faint">
        <Code class="size-3.5" /><Kbd keys={preferences.keys('newTab')} /> starts a query from anywhere in this area
      </p>
    </div>
  </div>
{/if}
