<script lang="ts">
  import Schedules from './Schedules.svelte'
  import Archived from './Archived.svelte'
  import ImportHistory from './ImportHistory.svelte'
  import Backup from './Backup.svelte'
</script>

<div id="schedules"><Schedules /></div>
<div id="archived"><Archived /></div>
<ImportHistory />
<Backup />
