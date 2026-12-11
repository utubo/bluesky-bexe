<script lang="ts">
  import { msg } from '$lib/i18n.svelte';
  import type { AttachedVideo } from '$lib/media/mediaAttachment';

  let {
    video = null,
    disabled = false,
    stopPropagation = false,
    onRemove,
  }: {
    video: AttachedVideo | null;
    disabled?: boolean;
    stopPropagation?: boolean;
    onRemove: () => void;
  } = $props();
</script>

{#if video}
  <div
    class="video-attachment-bar"
    onmousedown={(e) => { if (stopPropagation) e.stopPropagation(); }}
    onclick={(e) => { if (stopPropagation) e.stopPropagation(); }}
  >
    <div class="video-item">
      <video
        src={video.previewUrl}
        class="video-preview"
        muted
        playsinline
        controls
      ></video>
      <button
        type="button"
        class="remove-btn"
        onclick={onRemove}
        {disabled}
        title={msg.composerRemoveImage}
      >
        <span class="icon-base icon-close" style="width: 12px; height: 12px;"></span>
      </button>
    </div>
  </div>
{/if}

<style>
  .video-attachment-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 4px 0;
  }

  .video-item {
    position: relative;
    display: inline-flex;
    align-items: center;
    max-width: 240px;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid var(--border-color);
    background: var(--bg-card);
  }

  .video-preview {
    display: block;
    max-width: 100%;
    max-height: 140px;
    object-fit: contain;
  }

  .remove-btn {
    position: absolute;
    top: 4px;
    right: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.65);
    color: #fff;
    cursor: pointer;
  }

  .remove-btn:hover:not(:disabled) {
    background: rgba(0, 0, 0, 0.85);
  }
</style>
