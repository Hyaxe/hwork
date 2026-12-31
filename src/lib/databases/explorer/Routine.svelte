<script lang="ts">
  import { onMount } from 'svelte'
  import {
    buildProcedureCall,
    buildFunctionCall,
    buildRoutineArguments
  } from 'common/libs/routineCalls'
  import { Button, Dialog, Field, Input, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { newQuery } from './actions'
  import { dismissed } from '../state.svelte'
  import type { Session, RoutineInfos } from '../sessions.svelte'
  let {
    session,
    schema,
    name,
    procedure,
    close
  }: { session: Session; schema: string; name: string; procedure: boolean; close: () => void } =
    $props()
  let info = $state.raw<RoutineInfos>()
  let error = $state('')
  let values = $state<string[]>([])
  const params = $derived((info?.parameters ?? []).filter((p) => p.context !== 'OUT'))
  function open() {
    const args = buildRoutineArguments(session.client, params, values)
    const template = procedure ? session.can.procedureCall : session.can.functionCall
    const wrapper = template?.includes('[{name}]') ? ']' : session.can.elementsWrapper
    const escape = (part: string) => part.replaceAll(wrapper, wrapper + wrapper)
    const quoted = (part: string) => wrapper + escape(part) + wrapper
    let target = escape(name)
    if (!template?.includes('{schema}') && session.can.schemas) {
      target = quoted(schema) + '.' + quoted(name)
      if (template?.includes(wrapper + '{name}' + wrapper)) target = target.slice(1, -1)
    }
    const sql = procedure
      ? buildProcedureCall(session.client, target, args, escape(schema))
      : buildFunctionCall(session.client, target, args, escape(schema), info?.returns === 'TABLE')
    close()
    newQuery(session.id, schema, sql)
  }
  let active = true
  async function read() {
    error = ''
    try {
      info = await session.ask<RoutineInfos>(
        procedure ? 'get-routine-informations' : 'get-function-informations',
        procedure ? { schema, routine: name } : { schema, func: name }
      )
      if (active && !params.length) open()
    } catch (e) {
      if (dismissed(e)) close()
      else error = (e as Error).message
    }
  }
  onMount(() => {
    void read()
    return () => {
      active = false
    }
  })
</script>

<Dialog title={'Run ' + name} {close}>
  {#if error}<p in:fade class="text-destructive">{error}</p>
    <Button onclick={read}>Retry</Button>
  {:else if !info}<Spinner />
  {:else}
    <form
      class="flex flex-col gap-3"
      id="routine"
      onsubmit={(e) => {
        e.preventDefault()
        open()
      }}
    >
      {#each params as param, i (i)}
        <Field label={param.name || 'Parameter ' + (i + 1)} hint={param.type}
          >{#snippet children(id)}
            <Input {id} placeholder={param.default ?? 'NULL'} bind:value={values[i]} />
          {/snippet}</Field
        >
      {/each}
    </form>
  {/if}
  {#snippet footer()}<Button variant="ghost" onclick={close}>Cancel</Button><Button
      disabled={!info}
      type="submit"
      form="routine">Open query</Button
    >{/snippet}
</Dialog>
