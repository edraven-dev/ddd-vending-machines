<script lang="ts">
  import SnackMachine from '../../components/snack-machine.svelte';

  let { data } = $props();
</script>

<SnackMachine snackMachine={data.snackMachine} />
