<script lang="ts">
  import { loadingOverlay } from '$lib/loadingOverlay.svelte';
  import { fade } from 'svelte/transition';
</script>

{#if loadingOverlay.visible}
  <div
    transition:fade={{ dulation: 100 }}
    class="fullscreen-loading"
    role="status"
    aria-live="assertive"
    aria-modal="true"
  >
    <div class="icon-base icon-end loading"></div>
  </div>
{/if}

<style>
  .fullscreen-loading {
    position: fixed;
    inset: 0;
    z-index: 9999;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--bg-app) 80%, transparent);
    color: var(--text-muted);
    pointer-events: all;
    cursor: progress;
  }
</style>
