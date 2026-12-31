<script lang="ts">
  import { Button, Dialog } from '$lib/ui'
  import ExplorerDialogs from './explorer/Dialogs.svelte'
  import ToolDialogs from './tools/Dialogs.svelte'
  import ConnectionDialog from './ConnectionDialog.svelte'
  import ReviewDialog from './ReviewDialog.svelte'
  import SaveDialog from './SaveDialog.svelte'
  import { databases } from './state.svelte'
  const dialog = $derived(databases.dialog)
  const close = () => (databases.dialog = null)
</script>

{#if dialog?.kind === 'connection'}
  <ConnectionDialog profile={dialog.profile} duplicate={dialog.duplicate} />
{:else if dialog?.kind === 'save'}
  <SaveDialog tab={dialog.tab} />
{:else if dialog?.kind === 'review'}
  <ReviewDialog tab={dialog.tab} />
{:else if dialog?.kind === 'close'}
  {const { tab } = $derived(dialog)}
  <Dialog title="Close {tab.table} with unsaved changes?" {close}>
    <p class="text-sm text-muted-foreground">{tab.pending === 1 ? 'One change has' : tab.pending + ' changes have'} not been written to the database.</p>
    {#snippet footer()}
      <Button
        variant="destructive"
        class="mr-auto"
        onclick={() => {
          databases.close(tab.key, true)
          close()
        }}>Discard and close</Button
      >
      <Button variant="ghost" onclick={close}>Cancel</Button>
      <Button data-autofocus onclick={() => (databases.dialog = { kind: 'review', tab })}>Review changes</Button>
    {/snippet}
  </Dialog>
{:else if dialog?.kind === 'discard'}
  {const { tab } = $derived(dialog)}
  <Dialog title="Close {tab.title} with unsaved changes?" {close}>
    <p class="text-sm text-muted-foreground">The changes have not been written to the database.</p>
    {#snippet footer()}
      <Button data-autofocus variant="ghost" onclick={close}>Keep editing</Button>
      <Button
        variant="destructive"
        onclick={() => {
          databases.close(tab.key, true)
          close()
        }}>Discard and close</Button
      >
    {/snippet}
  </Dialog>
{:else if dialog?.kind === 'schema' || dialog?.kind === 'attach' || dialog?.kind === 'extensions'}
  <ExplorerDialogs {dialog} {close} />
{:else if dialog?.kind === 'export' || dialog?.kind === 'import' || dialog?.kind === 'copySchema' || dialog?.kind === 'importFile' || dialog?.kind === 'fakeRows'}
  <ToolDialogs {dialog} {close} />
{:else if dialog?.kind === 'remove'}
  {const { profile } = $derived(dialog)}
  <Dialog title="Remove {profile.name}?" {close}>
    <p class="text-sm text-muted-foreground">
      Its saved queries, history and remembered password are deleted here. {profile.engine === 'sqlite' ? 'The database file stays where it is.' : 'The database itself is not touched.'}
    </p>
    {#snippet footer()}
      <Button data-autofocus variant="ghost" onclick={close}>Cancel</Button>
      <Button
        variant="destructive"
        onclick={() => {
          void databases.remove(profile)
          close()
        }}>Remove</Button
      >
    {/snippet}
  </Dialog>
{:else if dialog?.kind === 'clear'}
  {const { profile } = $derived(dialog)}
  <Dialog title="Clear the history of {profile.name}?" {close}>
    <p class="text-sm text-muted-foreground">Saved queries stay.</p>
    {#snippet footer()}
      <Button data-autofocus variant="ghost" onclick={close}>Cancel</Button>
      <Button
        variant="destructive"
        onclick={() => {
          void databases.clearHistory(profile.id)
          close()
        }}>Clear history</Button
      >
    {/snippet}
  </Dialog>
{/if}
