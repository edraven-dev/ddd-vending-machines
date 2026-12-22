<script lang="ts">
  import Atm from '../../components/atm.svelte';

  let { data } = $props();
</script>

<Atm atm={data.atm} />
