<script lang="ts">
  import { Button, Dialog, Field, Switch } from '$lib/ui'
  import { app, type Interaction } from '../app.svelte'
  import Secret from '../Secret.svelte'

  let { request }: { request: Interaction } = $props()
  let secret = $state('')
  let remember = $state(true)
  const label = $derived(
    /^Private key passphrase/.test(request.detail ?? '')
      ? 'Passphrase'
      : /^Connection string/.test(request.detail ?? '')
        ? 'Connection string'
        : 'Password'
  )
</script>

<Dialog
  title={request.title}
  description={request.detail}
  close={() => app.answer(request.id, null)}
  class="w-[min(420px,calc(100vw-32px))]"
>
  <form
    id="password-form"
    class="flex flex-col gap-4 pt-1"
    onsubmit={(event) => {
      event.preventDefault()
      void app.answer(request.id, { secret, remember: remember && !request.temporary })
    }}
  >
    <Field {label}
      >{#snippet children(id)}<Secret {id} data-autofocus bind:value={secret} />{/snippet}</Field
    >
    {#if !request.temporary}<label class="flex items-center justify-between gap-4 text-sm"
        ><span
          >Remember on this computer<span class="block text-xs text-muted-foreground"
            >Encrypted for your Windows user.</span
          ></span
        ><Switch bind:checked={remember} /></label
      >{/if}
  </form>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => app.answer(request.id, null)}>Cancel</Button>
    <Button type="submit" form="password-form">Continue</Button>
  {/snippet}
</Dialog>
