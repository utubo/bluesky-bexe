<script lang="ts">
  import { msg } from '$lib/i18n.svelte';
  import type { AttachedImage } from '$lib/utils/imageAttachment';

  let {
    images = [],
    nsfw = $bindable(false),
    stopPropagation = false,
    onRemove,
  }: {
    images: AttachedImage[];
    nsfw?: boolean;
    stopPropagation?: boolean;
    onRemove: (index: number) => void;
  } = $props();

  function handleStop(e: Event) {
    if (stopPropagation) {
      e.stopPropagation();
    }
  }
</script>

{#if images.length > 0}
  <div
    class="attached-images-preview"
    onmousedown={handleStop}
    onclick={handleStop}
    onfocusin={handleStop}
  >
    {#each images as img, idx (img.previewUrl)}
      <div class="thumb-wrapper">
        <img src={img.previewUrl} alt="attachment" />
        <button
          type="button"
          class="remove-thumb-btn"
          onclick={(e) => {
            handleStop(e);
            onRemove(idx);
          }}
          title={msg.composerRemoveImage}
        >
          <span class="icon-base icon-close" style="width: 12px; height: 12px; stroke-width: 3;"></span>
        </button>
      </div>
    {/each}
    <button
      type="button"
      class="tool-btn nsfw-btn"
      class:active={nsfw}
      onclick={(e) => {
        handleStop(e);
        nsfw = !nsfw;
      }}
      title={msg.composerNSFW}
    >
      <span class="icon-base icon-nsfw"></span>
    </button>
  </div>
{/if}

<style>
  .attached-images-preview {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .thumb-wrapper {
    position: relative;
    width: 56px;
    height: 56px;
    border-radius: 6px;
    overflow: hidden;
    flex-shrink: 0;
    border: 1px solid var(--border-color);
  }

  .thumb-wrapper img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .remove-thumb-btn {
    position: absolute;
    top: 3px;
    right: 3px;
    background: #000c;
    color: white;
    border: none;
    border-radius: 50%;
    width: 20px;
    height: 20px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: background 0.2s;
  }

  .remove-thumb-btn:hover {
    color: var(--text-btn-primary);
    background: var(--danger-color);
  }

  .tool-btn .icon-base {
    width: 18px;
    height: 18px;
  }

  .nsfw-btn {
    display: flex;
    align-items: end;
    padding: 0px;
    background: none !important;
  }

  .tool-btn.nsfw-btn:hover,
  .tool-btn.nsfw-btn:focus {
    background-color: var(--bg-gray-hover);
    color: var(--text-main);
  }
</style>
