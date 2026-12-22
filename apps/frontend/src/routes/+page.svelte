<script lang="ts">
  import Management from '../components/management.svelte';

  let { data } = $props();
</script>

<Management headOffice={data.headOffice} />
