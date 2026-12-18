<script lang="ts">
  import { msg } from '$lib/i18n.svelte';
  import type { AttachedImage } from '$lib/utils/imageAttachment';

  let {
    images = $bindable<AttachedImage[]>([]),
    nsfw = $bindable(false),
    stopPropagation = false,
    onRemove,
    onReorder,
  }: {
    images: AttachedImage[];
    nsfw?: boolean;
    stopPropagation?: boolean;
    onRemove: (index: number) => void;
    onReorder?: (fromIndex: number, toIndex: number) => void;
  } = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let draggedIndex = $state<number | null>(null);
  let dragOverIndex = $state<number | null>(null);
  let dropPosition = $state<'before' | 'after' | null>(null);
  let ghost = $state<{
    src: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  function handleStop(e: Event) {
    if (stopPropagation) {
      e.stopPropagation();
    }
  }

  function reorderArray<T>(items: T[], from: number, to: number): T[] {
    if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
      return items;
    }
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  }

  function resetDragState() {
    draggedIndex = null;
    dragOverIndex = null;
    dropPosition = null;
    ghost = null;
  }

  function handlePointerDown(e: PointerEvent, index: number) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('.remove-thumb-btn')) return;

    handleStop(e);

    const sourceEl = e.currentTarget as HTMLElement;
    const sourceRect = sourceEl.getBoundingClientRect();
    const sourcePreviewUrl = images[index]?.previewUrl ?? '';

    const startX = e.clientX;
    const startY = e.clientY;
    let isDragging = false;
    let currentOverIndex: number | null = null;
    let currentDropPos: 'before' | 'after' | null = null;

    const updateTargetFromPoint = (clientX: number) => {
      if (!containerEl) return;
      const wrappers = Array.from(containerEl.querySelectorAll<HTMLElement>('[data-thumb-index]'));

      for (const el of wrappers) {
        const rect = el.getBoundingClientRect();
        if (clientX >= rect.left && clientX <= rect.right) {
          const idx = Number(el.dataset.thumbIndex);
          if (Number.isNaN(idx)) return;
          currentOverIndex = idx;
          currentDropPos = clientX > rect.left + rect.width / 2 ? 'after' : 'before';
          dragOverIndex = currentOverIndex;
          dropPosition = currentDropPos;
          return;
        }
      }
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (!isDragging && Math.hypot(dx, dy) > 6) {
        isDragging = true;
        draggedIndex = index;
      }

      if (!isDragging) return;

      ghost = {
        src: sourcePreviewUrl,
        x: moveEvent.clientX,
        y: moveEvent.clientY,
        width: sourceRect.width,
        height: sourceRect.height,
      };

      updateTargetFromPoint(moveEvent.clientX);
    };

    const cleanupListeners = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    const onPointerUp = () => {
      cleanupListeners();

      if (isDragging && currentOverIndex !== null) {
        const from = index;
        let to = currentOverIndex + (currentDropPos === 'after' ? 1 : 0);
        if (from < to) {
          to -= 1;
        }
        to = Math.max(0, Math.min(images.length - 1, to));

        if (from !== to) {
          images = reorderArray(images, from, to);
          onReorder?.(from, to);
        }

        const suppressClick = (clickEvent: MouseEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        window.addEventListener('click', suppressClick, { capture: true, once: true });
        setTimeout(() => {
          window.removeEventListener('click', suppressClick, { capture: true });
        }, 0);
      }

      resetDragState();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }
</script>

{#if images.length > 0}
  <div
    bind:this={containerEl}
    class="attached-images-preview"
    onmousedown={handleStop}
    onclick={handleStop}
    onfocusin={handleStop}
  >
    {#each images as img, idx (img.previewUrl)}
      <div
        class="thumb-wrapper"
        class:dragging={draggedIndex === idx}
        class:drag-over-before={dragOverIndex === idx && dropPosition === 'before' && draggedIndex !== idx}
        class:drag-over-after={dragOverIndex === idx && dropPosition === 'after' && draggedIndex !== idx}
        data-thumb-index={idx}
        role="listitem"
        onpointerdown={(e) => handlePointerDown(e, idx)}
      >
        <img src={img.previewUrl} alt="attachment" />
        <span class="order-badge">{idx + 1}</span>
        <button
          type="button"
          class="remove-thumb-btn"
          onpointerdown={(e) => {
            handleStop(e);
            e.stopPropagation();
          }}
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

  {#if ghost}
    <div
      class="drag-ghost"
      style:left={`${ghost.x}px`}
      style:top={`${ghost.y}px`}
      style:width={`${ghost.width}px`}
      style:height={`${ghost.height}px`}
    >
      <img src={ghost.src} alt="" />
    </div>
  {/if}
{/if}

<style>
  .attached-images-preview {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding: 2px 0;
  }

  .thumb-wrapper {
    position: relative;
    width: 56px;
    height: 56px;
    border-radius: 6px;
    overflow: hidden;
    flex-shrink: 0;
    border: 1px solid var(--border-color);
    /* Disabled on Windows WebView2 due to inconsistent cursor rendering. */
    user-select: none;
    touch-action: none;
    transition: transform 0.15s ease, opacity 0.15s ease;
  }

  .thumb-wrapper.dragging {
    opacity: 0.35;
    transform: scale(0.95);
    outline: 2px dashed var(--accent-color, #1d9bf0);
    outline-offset: -2px;
  }

  .thumb-wrapper.drag-over-before {
    box-shadow: inset 3px 0 0 var(--accent-color, #1d9bf0);
  }

  .thumb-wrapper.drag-over-after {
    box-shadow: inset -3px 0 0 var(--accent-color, #1d9bf0);
  }

  .thumb-wrapper img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
    -webkit-user-drag: none;
  }

  .order-badge {
    position: absolute;
    bottom: 3px;
    left: 3px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-main) 50%, transparent);
    color: #fff;
    font-size: 10px;
    font-weight: 600;
    line-height: 16px;
    text-align: center;
    pointer-events: none;
  }

  .remove-thumb-btn {
    position: absolute;
    top: 3px;
    right: 3px;
    background: color-mix(in srgb, var(--text-main) 50%, transparent);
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
    opacity: 0;
    transition: 0.2s;
  }

  .thumb-wrapper:hover .remove-thumb-btn {
    opacity: 1;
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

  .drag-ghost {
    position: fixed;
    z-index: 9999;
    pointer-events: none;
    transform: translate(-50%, -50%) scale(1.06) rotate(-2deg);
    border-radius: 6px;
    overflow: hidden;
    box-shadow: 0 8px 20px #0006;
    opacity: 0.92;
  }

  .drag-ghost img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
</style>
