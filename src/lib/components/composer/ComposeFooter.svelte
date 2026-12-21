<script lang="ts">
  import { settingsStore } from '$lib/settingsStore.svelte';
  import { maskEnclosedText } from '$lib/composerSubmit';

  let {
    content = '',
    postLength = 0,
  }: {
    content: string;
    postLength: number;
  } = $props();

  let maskedContent = $derived(maskEnclosedText(content));
  let hasMaskedPreview = $derived(Boolean(content) && maskedContent !== content);

  // Extract a single-line snippet centered around the first masked character run when possible.
  let maskPreviewSnippet = $derived.by(() => {
    if (!hasMaskedPreview) return '';
    const singleLine = maskedContent.replace(/\s+/g, ' ').trim();
    const maskChar = settingsStore.maskChar || '○';
    const idx = singleLine.indexOf(maskChar);
    if (idx === -1 || singleLine.length <= 36) {
      return singleLine;
    }
    const start = Math.max(0, idx - 8);
    const prefix = start > 0 ? '…' : '';
    return `${prefix}${singleLine.slice(start, start + 36)}…`;
  });
</script>

{#if hasMaskedPreview || postLength > 200}
  <div class="post-length-footer">
    {#if hasMaskedPreview}
      <span class="mask-preview-wrapper" title={maskedContent}>
        <span class="icon-base icon-mask mask-preview-icon"></span>
        <span class="mask-preview-inline">
          {maskPreviewSnippet}
        </span>
      </span>
    {/if}
    {#if postLength > 200}
      <div class="post-length" class:exceeded={postLength > 300}>
        {postLength}/300
      </div>
    {/if}
  </div>
{/if}

<style>
  .post-length-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 0 4px;
  }

  .mask-preview-wrapper {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    color: var(--text-muted);
  }

  .mask-preview-icon {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
  }

  .mask-preview-inline {
    min-width: 0;
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .post-length {
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .post-length.exceeded {
    color: var(--danger-color);
    font-weight: 600;
  }
</style>
