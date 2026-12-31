<script lang="ts">
  import { Button, Input, Select } from '$lib/ui'
  import { fade, slide, flip } from '$lib/ui/motion'
  import type { Definition, Kind } from './objects'
  import type { Session } from '../sessions.svelte'
  import { options, id, move } from './table'
  let {
    kind,
    d,
    session,
    existing,
    users
  }: { kind: Kind; d: Definition; session: Session; existing: boolean; users: string[] } = $props()
  const can = $derived(session.can)
  const types = $derived(can.dataTypes?.flatMap((g) => g.types.map((t) => t.name)) ?? [])
  const routine = $derived(kind === 'routine'),
    fn = $derived(kind === 'function')
  const context = $derived(routine ? can.procedureContext : can.functionContext)
  const langs = $derived(kind === 'triggerFunction' ? can.triggerFunctionlanguages : can.languages)
  const intervals =
    'YEAR QUARTER MONTH WEEK DAY HOUR MINUTE SECOND YEAR_MONTH DAY_HOUR DAY_MINUTE DAY_SECOND HOUR_MINUTE HOUR_SECOND MINUTE_SECOND'.split(
      ' '
    )
  const events = ['INSERT', 'UPDATE', 'DELETE']
  const params = $derived(d.parameters ?? [])
  const tables = $derived(session.schema(d.schema)?.tables?.map((t) => t.name) ?? [])
  function toggle(event: string) {
    if (Array.isArray(d.event))
      d.event = d.event.includes(event) ? d.event.filter((e) => e !== event) : [...d.event, event]
  }
</script>

<div class="flex flex-wrap items-end gap-3 p-3 text-xs text-muted-foreground" in:fade>
  {#if can.definer && kind !== 'triggerFunction' && kind !== 'sequence' && kind !== 'userType'}
    <label
      >Definer<Select
        options={options(['', ...users, d.definer ?? ''])}
        bind:value={d.definer}
      /></label
    >
  {/if}
  {#if kind === 'view' || kind === 'materializedView'}
    {#if can.viewAlgorithm}<label
        >Algorithm<Select
          options={options(['UNDEFINED', 'MERGE', 'TEMPTABLE'])}
          bind:value={d.algorithm}
        /></label
      >{/if}
    {#if can.viewSqlSecurity}<label
        >SQL security<Select options={options(['DEFINER', 'INVOKER'])} bind:value={d.security} /></label
      >{/if}
    {#if can.viewUpdateOption}<label
        >Check option<Select
          options={options(['', 'CASCADED', 'LOCAL'])}
          bind:value={d.updateOption}
        /></label
      >{/if}
  {:else if kind === 'trigger'}
    <fieldset disabled={existing && can.triggerOnlyRename} class="flex flex-wrap items-end gap-3">
      <label
        >Table<Select
          aria-label="Trigger table"
          options={options([...tables, d.table ?? ''])}
          bind:value={d.table}
        /></label
      >
      <label>Timing<Select options={options(can.triggerActivations)} bind:value={d.activation} /></label
      >
      {#if can.triggerMultipleEvents}
        {#each events as event}<label class="flex h-8 items-center gap-2"
            ><input
              type="checkbox"
              checked={d.event?.includes(event)}
              onchange={() => toggle(event)}
            />{event}</label
          >{/each}
      {:else}<label
          >Event<Select
            options={options(events)}
            value={String(d.event)}
            onChange={(v) => (d.event = String(v))}
          /></label
        >{/if}
    </fieldset>
  {:else if routine || fn || kind === 'triggerFunction'}
    {#if langs?.length}<label>Language<Select options={options(langs)} bind:value={d.language} /></label
      >{/if}
    {#if routine || fn}
      {#if fn && !can.functionHeaderInSql}
        <label
          >Returns<Select
            options={options([...(can.functionReturns ?? []), ...types, d.returns ?? ''])}
            bind:value={d.returns}
          /></label
        >
        {#if can.parametersLength}<label
            >Length<Input class="w-24" bind:value={d.returnsLength} /></label
          >{/if}
      {/if}
      {#if can.routineSecurity}<label
          >SQL security<Select
            options={options(['DEFINER', 'INVOKER'])}
            bind:value={d.security}
          /></label
        >{/if}
      {#if routine ? can.procedureDataAccess : can.functionDataAccess}<label
          >Data access<Select
            options={options(['CONTAINS SQL', 'NO SQL', 'READS SQL DATA', 'MODIFIES SQL DATA'])}
            bind:value={d.dataAccess}
          /></label
        >{/if}
      {#if routine ? can.procedureDeterministic : can.functionDeterministic}<label
          class="flex h-8 items-center gap-2"
          ><input type="checkbox" bind:checked={d.deterministic} />Deterministic</label
        >{/if}
      {#if routine || !can.functionHeaderInSql}
        <div class="grid w-full gap-2">
          {#each params as p, i (p)}
            <div class="flex items-center gap-2" animate:flip transition:slide>
              <Input
                class="max-w-52"
                placeholder="Parameter name"
                aria-label="Parameter name"
                bind:value={p.name}
              />
              <Select
                aria-label="Parameter type"
                options={options([...types, p.type])}
                bind:value={p.type}
              />
              {#if can.parametersLength}<Input
                  class="w-24"
                  aria-label="Length"
                  placeholder="Length"
                  bind:value={p.length}
                />{/if}
              {#if context}<Select
                  aria-label="Mode"
                  options={options(routine ? can.procedureContextValues : ['IN', 'OUT', 'INOUT'])}
                  bind:value={p.context}
                />{/if}
              {#if i}<Button size="sm" variant="ghost" onclick={() => move(params, i, -1)}
                  >Move up</Button
                >{/if}
              <Button size="sm" variant="ghost" onclick={() => params.splice(i, 1)}>Remove</Button>
            </div>
          {/each}
          <Button
            class="justify-self-start"
            size="sm"
            variant="secondary"
            onclick={() =>
              (d.parameters = [
                ...params,
                { _antares_id: id(), name: '', context: 'IN', type: types[0], length: '' }
              ])}>Add parameter</Button
          >
        </div>
      {/if}
    {/if}
  {:else if kind === 'scheduler'}
    <label
      >State<Select
        options={options(['ENABLE', 'DISABLE', 'DISABLE ON SLAVE'])}
        bind:value={d.state}
      /></label
    >
    <label
      >Schedule<Select
        options={options(['EVERY', 'ONCE'])}
        value={d.execution}
        onChange={(v) => {
          d.execution = String(v)
          if (!d.every?.length) d.every = ['1', 'DAY']
        }}
      /></label
    >
    {#if d.execution === 'EVERY' && d.every}
      <label>Every<Input class="w-20" bind:value={d.every[0]} /></label>
      <label>Unit<Select options={options(intervals)} bind:value={d.every[1]} /></label>
      <label>Starts<Input placeholder="YYYY-MM-DD HH:mm:ss" bind:value={d.starts} /></label>
      <label>Ends<Input placeholder="YYYY-MM-DD HH:mm:ss" bind:value={d.ends} /></label>
    {:else}<label>At<Input placeholder="YYYY-MM-DD HH:mm:ss" bind:value={d.at} /></label>{/if}
    <label class="flex h-8 items-center gap-2"
      ><input type="checkbox" bind:checked={d.preserve} />Preserve on completion</label
    >
  {:else if kind === 'sequence'}
    <label
      >{existing ? 'Next value' : 'Start'}<Input
        placeholder="Server default"
        bind:value={d.nextValue}
      /></label
    >
    <label>Increment<Input bind:value={d.increment} /></label>
    <label>Minimum<Input placeholder="Server default" bind:value={d.minValue} /></label>
    <label>Maximum<Input placeholder="Server default" bind:value={d.maxValue} /></label>
    <label class="flex h-8 items-center gap-2"
      ><input type="checkbox" bind:checked={d.cycle} />Cycle</label
    >
    {#if d.usedBy?.length}<p class="w-full">Used by {d.usedBy.join(', ')}</p>{/if}
  {:else if kind === 'userType'}
    <label
      >Kind<Select
        disabled={existing}
        options={options(['enum', 'composite', 'domain', 'range'])}
        bind:value={d.kind}
      /></label
    >
    {#if d.kind === 'domain' || d.kind === 'range'}
      <label
        >{d.kind === 'domain' ? 'Base type' : 'Subtype'}<Input
          disabled={existing}
          placeholder="Type and length"
          bind:value={d.baseType}
        /></label
      >
    {/if}
    {#if d.kind === 'domain'}<label>Default expression<Input bind:value={d.default} /></label>
      <label class="flex h-8 items-center gap-2"
        ><input type="checkbox" bind:checked={d.notNull} />Not null</label
      >{/if}
    {#if d.kind !== 'range'}
      {const items = $derived(d.kind === 'enum' ? d.values! : d.kind === 'domain' ? d.checks! : d.attributes!)}
      <div class="grid w-full gap-2">
        {#each items as item, i (item)}
          <div class="flex items-center gap-2" animate:flip transition:slide>
            <Input aria-label="Name" placeholder="Name" bind:value={item.name} />
            {#if 'type' in item}<Input
                aria-label="Attribute type"
                placeholder="Type and length"
                bind:value={item.type}
              />
            {:else if 'clause' in item}<Input
                aria-label="Check expression"
                placeholder="Check expression"
                bind:value={item.clause}
              />{/if}
            {#if i && !item.oldName && d.kind !== 'domain' && (d.kind === 'enum' || !items[i - 1].oldName)}<Button
                size="sm"
                variant="ghost"
                onclick={() => move(items, i, -1)}>Move up</Button
              >{/if}
            {#if d.kind !== 'enum' || !item.oldName}<Button
                size="sm"
                variant="ghost"
                onclick={() => items.splice(i, 1)}>Remove</Button
              >{/if}
          </div>
        {/each}
        <Button
          class="justify-self-start"
          size="sm"
          variant="secondary"
          onclick={() => {
            if (d.kind === 'enum') d.values!.push({ name: '' })
            else if (d.kind === 'domain') d.checks!.push({ name: '', clause: '' })
            else d.attributes!.push({ name: '', type: '' })
          }}>Add {d.kind === 'enum' ? 'value' : d.kind === 'domain' ? 'check' : 'attribute'}</Button
        >
      </div>
    {/if}
  {/if}
  {#if ((routine || fn) && can.comment) || ['scheduler', 'userType', 'sequence'].includes(kind)}
    <label class="min-w-52 grow">Comment<Input bind:value={d.comment} /></label>
  {/if}
</div>

<style>
  label:not(.flex) {
    display: grid;
    gap: 4px;
  }
</style>
