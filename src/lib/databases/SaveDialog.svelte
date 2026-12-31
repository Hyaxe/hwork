<script lang="ts">
  import { untrack } from 'svelte'
  import { Button, Dialog, Field, Input, Switch } from '$lib/ui'
  import { databases, type QueryTab } from './state.svelte'

  let { tab }: { tab: QueryTab } = $props()
  const entries = $derived((databases.libraries[tab.connection] ?? []).filter((e) => e.title))
  const entry = untrack(() => entries.find((e) => e.id === tab.saved?.key))
  let title = $state(entry?.title ?? untrack(() => tab.name || (tab.sql.trim() ? tab.title : '')))
  let folder = $state(entry?.folder ?? '')
  let tags = $state((entry?.tags ?? []).join(', '))
  let favorite = $state(!!entry?.favorite)
  let error = $state('')
  let busy = $state(false)
  const folders = $derived([...new Set(entries.map((e) => e.folder).filter(Boolean))].sort())
  const taken = $derived(entries.some((e) => e.title === title.trim() && e.id !== tab.saved?.key))
  const close = () => (databases.dialog = null)
  async function save() {
    if (!title.trim() || busy) return
    busy = true
    try {
      await databases.save(tab, {
        title: title.trim(),
        folder: folder.trim(),
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        favorite
      })
      close()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
</script>

<Dialog
  title={entry ? 'Saved query' : 'Save query'}
  description="On {databases.profile(tab.connection)?.name}"
  {close}
>
  <form
    id="save-query"
    class="flex flex-col gap-4 pt-1"
    onsubmit={(e) => {
      e.preventDefault()
      void save()
    }}
  >
    <Field label="Name" hint={taken ? 'Replaces the saved query with this name.' : undefined} {error}>
      {#snippet children(id)}
        <Input
          {id}
          data-autofocus
          bind:value={title}
          maxlength={128}
          onfocus={(e) => e.currentTarget.select()}
        />{/snippet}
    </Field>
    <div class="grid grid-cols-2 gap-3">
      <Field label="Folder">
        {#snippet children(id)}<Input
            {id}
            bind:value={folder}
            maxlength={100}
            placeholder="None"
            list="{id}-folders"
            autocomplete="off"
          />
          <datalist id="{id}-folders"
            >{#each folders as item (item)}<option value={item}></option>{/each}</datalist
          >{/snippet}
      </Field>
      <Field label="Tags">
        {#snippet children(id)}<Input
            {id}
            bind:value={tags}
            placeholder="billing, weekly"
            autocomplete="off"
          />{/snippet}
      </Field>
    </div>
    <label class="flex items-center justify-between gap-4 text-sm"
      >Keep at the top of the list<Switch bind:checked={favorite} /></label
    >
  </form>
  {#snippet footer()}
    <Button variant="ghost" onclick={close}>Cancel</Button>
    <Button type="submit" form="save-query" disabled={!title.trim() || busy}>Save</Button>
  {/snippet}
</Dialog>
