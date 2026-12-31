<script lang="ts">
  import { databases, type ToolTab } from '../state.svelte'
  import type { Profile } from '../types'
  import { Button, Spinner } from '$lib/ui'
  import { message } from './helpers'
  import Compare from './Compare.svelte'
  import Monitor from './Monitor.svelte'
  import Diagram from './Diagram.svelte'
  import Users from './Users.svelte'
  let { tab, profile }: { tab: ToolTab; profile: Profile } = $props()
  const session = $derived(databases.session(profile.id)!)
  let retry = $state(0)
  const ready = $derived.by(() => {
    void retry
    return session.connect()
  })
</script>

<div class="arrive flex min-h-0 grow flex-col text-sm">
  {#await ready}<div class="m-auto"><Spinner /></div>
  {:then}
    {#if tab.tool === 'diagram'}<Diagram {session} schema={tab.schema} />
    {:else if tab.tool === 'compare'}<Compare {session} schema={tab.schema} />
    {:else if tab.tool === 'users' && session.can.usersManagement}<Users
        {session}
        readonly={profile.readonly}
      />
    {:else if (tab.tool === 'processes' && session.can.processesList) || (tab.tool === 'variables' && session.can.variables)}<Monitor
        {session}
        processes={tab.tool === 'processes'}
        readonly={profile.readonly}
      />
    {:else}<p class="m-auto text-muted-foreground">This server does not support {tab.title}.</p>{/if}
  {:catch e}<div class="m-auto">{message(e)} <Button onclick={() => retry++}>Reconnect</Button></div>
  {/await}
</div>
