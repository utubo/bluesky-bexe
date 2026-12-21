<script lang="ts">
  import { customTooltip } from '$lib/customTooltipStore.svelte';
  import { getDisplayName } from '$lib/bsky';
  import { computeTextDiff } from '$lib/textDiff';

  const SLIDE_INTERVAL_MS = 1500;
  let activeIndex = $state(0);
  let waitSlideShow = $state(0);
  let diffParts = $derived(
    customTooltip.text && customTooltip.compareText
      ? computeTextDiff(customTooltip.text, customTooltip.compareText)
      : null
  );

  $effect(() => {
    const imgs = customTooltip.images;
    activeIndex = 0;

    if (imgs.length <= 1) {
      return;
    }

    const timerId = window.setInterval(() => {
      if (activeIndex < imgs.length - 1){
        activeIndex += 1;
      } else if (waitSlideShow > 1) {
        waitSlideShow -= 1;
      } else if (waitSlideShow === 1) {
        waitSlideShow = 0;
        activeIndex = 0;
      } else {
        waitSlideShow = 3;
      }
    }, SLIDE_INTERVAL_MS);

    return () => {
      window.clearInterval(timerId);
    };
  });

  const currentImageSrc = $derived(
    customTooltip.images.length !== 0
      ? customTooltip.images[activeIndex] ?? customTooltip.images[0]
      : '',
  );
</script>

{#if customTooltip.asModal}
  <div
    class="tooltip-overlay"
    onclick={() => customTooltip.asModal = false}
    onkeydown={() => customTooltip.asModal = false}
  ></div>
{/if}

<article
  class="custom-tooltip"
  class:as-modal={customTooltip.asModal}
  tabindex="0"
>
  {#if customTooltip.title}
    <div class="custom-tooltip-title">{customTooltip.title}</div>
  {/if}
  {#if customTooltip.images.length !== 0}
    <div class="image-tooltip">
      <img class="image-tooltip-img" src={currentImageSrc} alt="preview"/>
      {#if customTooltip.images.length > 1}
        <div class="image-tooltip-count">
          {activeIndex + 1}/{customTooltip.images.length}
        </div>
      {/if}
    </div>
  {/if}

  {#if customTooltip.profile}
    <div class="mention-tooltip">
      <div class="tooltip-header">
        {#if customTooltip.profile.avatar}
          <img src={customTooltip.profile.avatar} alt="avatar" class="tooltip-avatar" />
        {/if}
        <div class="tooltip-names">
          <div class="tooltip-display-name">{getDisplayName(customTooltip.profile)}</div>
          <div class="tooltip-handle">@{customTooltip.profile.handle}</div>
        </div>
      </div>
      {#if customTooltip.profile.description}
        <div class="tooltip-bio">{customTooltip.profile.description}</div>
      {/if}
    </div>
  {/if}

  {#if customTooltip.text}
    <div class="text-tooltip" tabindex="0">
      {#if diffParts}
        {#each diffParts as part}
          {#if part.type === 'removed'}
            <del class="diff-removed">{part.value}</del>
          {:else if part.type === 'added'}
            <mark class="diff-added">{part.value}</mark>
          {:else if part.type === 'replaced'}
            <ins class="diff-replaced">{part.value}</ins>
          {:else}
            <span>{part.value}</span>
          {/if}
        {/each}
      {:else}
        {customTooltip.text}
      {/if}
    </div>
  {/if}
</article>

<style>
  .custom-tooltip {
    display: none;
    flex-direction: column;
    position: fixed;
    background: var(--bg-card);
    border: 3px double var(--border-color);
    border-radius: var(--rad-lg);
    box-shadow: var(--box-shadow);
    overflow: hidden;
    z-index: 99999;
    pointer-events: none;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 32px);
    animation: fadeIn var(--dur-slow);
  }
  .custom-tooltip:has(.image-tooltip) {
    max-width: calc(100vw - 60px);
    max-height: calc(100vh - 60px);
    width: 80vw;
    overflow-y: auto;
  }
  .custom-tooltip:has(.text-tooltip) {
    width: 80vw;
    overflow-y: auto;
  }
  .custom-tooltip:has(.mention-tooltip) {
    width: 200px;
  }

  :global(body:has(.custom-tooltip-target:hover) .custom-tooltip) {
    display: flex;
  }

  .as-modal {
    display: flex;
    pointer-events: auto;
  }

  .tooltip-overlay {
    position: fixed;
    inset: 0;
    background-color: transparent;
    z-index: 1000;
  }

  .custom-tooltip-title {
    font-size: var(--font-sm);
    padding: var(--sp-xs) var(--sp-lg);
    background: var(--bg-app);
  }

  .image-tooltip-img {
    max-width: calc(100vw - 60px);
    max-height: calc(100vh - 60px - var(--sp-xs) * 2);
    vertical-align: bottom;
  }

  .image-tooltip-count {
    color: var(--accent-color);
    display: flex;
    line-height: 1;
    justify-items: center;
    justify-content: center;
    padding: var(--sp-xs);
  }

  .mention-tooltip {
    padding: var(--sp-lg);
  }

  .tooltip-header {
    display: flex;
    gap: var(--sp-lg);
    align-items: center;
    margin-bottom: var(--sp-md);
  }

  .tooltip-avatar {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    object-fit: cover;
  }

  .tooltip-display-name {
    font-weight: bold;
  }

  .tooltip-handle {
    color: var(--text-muted);
    font-size: var(--font-xs);
  }

  .tooltip-bio {
    color: var(--text-muted);
    font-size: var(--font-xs);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    white-space: pre-wrap;
  }

  .text-tooltip {
    padding: var(--sp-lg);
    font-size: var(--font-lg);
    white-space: pre-wrap;
  }

  .diff-removed {
    opacity: 0.4;
    text-decoration: line-through;
  }

  .diff-added, .diff-replaced {
    color: var(--accent-color);
    text-decoration: none;
    background: color-mix(in srgb, var(--accent-color) 12%, transparent);
  }
</style>
