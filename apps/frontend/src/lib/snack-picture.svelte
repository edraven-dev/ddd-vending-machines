<script lang="ts">
  let { name, class: className }: { name: string; class: string } = $props();
</script>

<svg class={['shrink-0', className]} viewBox="0 0 48 48" aria-hidden="true">
  {#if name === 'Chocolate'}
    <path fill="#7c4a2a" d="M13 2h22v22H13z" />
    <path stroke="#54301a" stroke-width="1.5" d="M20.3 2v22M27.7 2v22M13 9h22M13 16h22" />
    <path fill="#e4e4e7" d="m11 20 4-3 5 3 4-3 4 3 5-3 4 3v4H11z" />
    <path fill="#b91c1c" d="M11 23h26v25H11z" />
    <path fill="#fbbf24" d="M11 30h26v9H11z" />
    <path fill="#7f1d1d" d="M15 33h18v3H15z" />
  {:else if name === 'Soda'}
    <path fill="#a1a1aa" d="M16 3h16l3 5v36l-3 4H16l-3-4V8z" />
    <path fill="#1d4ed8" d="M13 9h22v34H13z" />
    <path fill="#e0f2fe" d="M13 30c8-9 14 4 22-7v8c-8 10-14-3-22 7z" />
    <path fill="#bfdbfe" d="M18 14h12v4H18z" />
  {:else if name === 'Gum'}
    <path fill="#e4e4e7" d="M14 6h6v14h-6zM21 3h6v17h-6zM28 6h6v14h-6z" />
    <path fill="#15803d" d="M11 16h26v32H11z" />
    <path fill="#dcfce7" d="M11 26h26v11H11z" />
    <path fill="#15803d" d="M16 30h16v3H16z" />
  {/if}
  <path fill="#ffffff" fill-opacity=".2" d="M15 16h4v32h-4z" />
</svg>
