<script lang="ts">
  import { onMount, onDestroy, getContext, tick } from 'svelte';
  import { msg } from '$lib/i18n.svelte';
  import { safely } from '$lib/errorStore.svelte';
  import { settingsStore } from '$lib/settingsStore.svelte';
  import { postReply, postWithImages } from '$lib/bsky';
  import { feedStore } from '$lib/feedStore.svelte';
  import { setSkipBlurScroll } from '$lib/windowState';
  import { dialog } from '$lib/dialog.svelte';
  import {
    MAX_IMAGES,
    type AttachedImage,
    appendAttachedImages,
    removeAttachedImageAt,
    clearAttachedImages,
    extractImagesFromClipboard,
  } from '$lib/imageAttachment';
  import ImageAttachmentBar from './ImageAttachmentBar.svelte';
  import type { ComposeTarget } from './ComposeBox.svelte';
  import { createComposeExecutor, isEnterSubmitKey } from '$lib/composerSubmit';
  let {
    composeTarget = null,
    onUpdateHasInput,
  }: {
    composeTarget: ComposeTarget | null;
    onUpdateHasInput: (hasInput: boolean) => void,
  } = $props();

  const executeComposePost = createComposeExecutor();

  // ==========================================
  // State & References
  // ==========================================

  let postContent = $state("");
  let isPosting = $state(false);
  let attachedImages = $state<AttachedImage[]>([]);
  let nsfw = $state(false);

  let textareaElem = $state<HTMLTextAreaElement | null>(null);
  let fileInputElem = $state<HTMLInputElement | null>(null);

  let placeholder = $derived(
    settingsStore.enterToSend ? msg.quickReplyPlaceholderEnter : msg.quickReplyPlaceholderNormal
  );

  // ==========================================
  // Content & Length Helpers
  // ==========================================

  // Count graphemes accurately for Bluesky 300-grapheme limit
  let postLength = $derived(
    [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(postContent)].length
  );

  // ==========================================
  // Lifecycle & Focus Helpers
  // ==========================================

  export function focusTextarea() {
    textareaElem?.focus({ preventScroll: true });
  }

  export function focus() {
    textareaElem?.focus();
  }

  function autoResize() {
    if (!textareaElem) return;
    textareaElem.style.height = 'auto';
    if (!postContent) return;
    textareaElem.style.height = `${Math.max(textareaElem.scrollHeight, 24)}px`;
  }

  onMount(() => {
    autoResize();
  });

  onDestroy(() => {
    // Release object URLs when component unmounts
    attachedImages = clearAttachedImages(attachedImages);
  });

  // ==========================================
  // Image Handling (Select, Paste, Remove)
  // ==========================================

  function handleFileSelect(e: Event) {
    const files = (e.target as HTMLInputElement).files;
    if (!files) return;
    attachedImages = appendAttachedImages(attachedImages, files, MAX_IMAGES);
    (e.target as HTMLInputElement).value = "";
    handleUpdateHasInput();
  }

  function handlePaste(e: ClipboardEvent) {
    const imageFiles = extractImagesFromClipboard(e);
    if (imageFiles.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      attachedImages = appendAttachedImages(attachedImages, imageFiles, MAX_IMAGES);
      handleUpdateHasInput();
    }
  }

  function removeImage(index: number) {
    attachedImages = removeAttachedImageAt(attachedImages, index);
    handleUpdateHasInput();
  }

  // ==========================================
  // Post Submission & Key Events
  // ==========================================

  function handleUpdateHasInput() {
    requestAnimationFrame(() => {
      onUpdateHasInput(postContent.length || attachedImages.length);
    });
  }

  async function handlePost() {
    await executeComposePost({
      content: postContent,
      tags: [], // or `tags` in ComposeBox
      composeTarget,
      attachedImages,
      nsfw,
      isEmpty: !postContent.trim() && attachedImages.length === 0,
      canSubmit: composeTarget?.type === 'reply', // in QuickReply
      onSetPosting: (v) => { isPosting = v; },
      onResetState: async (cleared) => {
        attachedImages = cleared;
        postContent = '';
        nsfw = false;
        await tick();
        autoResize();
        handleUpdateHasInput();
      },
    });
  }

  function handleKeydown(e: KeyboardEvent) {
    handleUpdateHasInput();
    if (isEnterSubmitKey(e)) {
      handlePost();
      return;
    }
    if (e.key === 'ArrowUp') {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        e.stopPropagation();
      } else if (textareaElem?.selectionStart) {
        e.stopPropagation();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        e.stopPropagation();
      } else if (textareaElem?.selectionStart < postContent.length) {
        e.stopPropagation();
      }
      return;
    }
  }

  function handleCloseDialog() {
    dialog.isOpen = false;
    requestAnimationFrame(() => textareaElem?.focus());
  }
</script>

<section class="compose-box">
  <div
    class="quick-reply-input-row"
    onmousedown={e => { e.stopPropagation(); }}
    onclick={e => { e.stopPropagation(); }}
    onfocusin={e => { e.stopPropagation(); }}
  >
    <div class="input-wrapper">
      <textarea
        bind:this={textareaElem}
        bind:value={postContent}
        class="quick-reply-textarea"
        class:empty={!postContent}
        oninput={autoResize}
        onkeydown={handleKeydown}
        onpaste={handlePaste}
        tabindex="0"
        rows="1"
        disabled={isPosting}
      ></textarea>

      {#if !postContent}
        <div class="quick-reply-placeholder">
          <span class="icon-base icon-quick-reply"></span>
          {placeholder}
        </div>
      {/if}
    </div>

    <button
      type="button"
      class="tool-btn"
      onclick={e => {
        setSkipBlurScroll();
        dialog.isOpen = true;
        fileInputElem?.click();
      }}
      title={msg.composerSelectImage}
      disabled={isPosting || attachedImages.length >= MAX_IMAGES}
    ><span class="icon-base icon-image"></span></button>
    <input
      type="file"
      accept="image/*"
      multiple
      bind:this={fileInputElem}
      onchange={e => {
        handleFileSelect(e);
        handleCloseDialog();
      }}
      oncancel={handleCloseDialog}
      style="display: none;"
    />
  </div>

  <!-- Render attached image previews below the input row -->
  <ImageAttachmentBar
    images={attachedImages}
    bind:nsfw
    stopPropagation={true}
    onRemove={removeImage}
  />

  {#if postLength > 200}
    <div class="post-length-footer">
      <div class="post-length" class:exceeded={postLength > 300}>
        {postLength}/300
      </div>
    </div>
  {/if}
</section>

<style>
  .compose-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 2px;
    padding-top: 2px;
    border-top: 1px solid var(--border-color);
    position: relative;
  }

  .quick-reply-input-row {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    position: relative;
  }

  .input-wrapper {
    flex: 1;
    position: relative;
    display: flex;
  }

  .quick-reply-textarea, .quick-reply-placeholder {
    box-sizing: border-box;
    font-family: inherit;
    font-size: 0.95em;
    line-height: 1.5;
    padding: 4px 0;
    min-height: calc(1.4em + 4px);
    max-height: 120px;
  }

  .quick-reply-textarea {
    flex: 1;
    resize: none;
    overflow-y: hidden;
    background: transparent;
    border: none;
    color: var(--text-main);
    outline: none;
  }

  .quick-reply-placeholder {
    position: absolute;
    display: flex;
    top: 0;
    left: 0;
    color: var(--text-muted);
    opacity: 0.7;
    align-items: center;
    pointer-events: none;
  }
  .icon-quick-reply {
    margin: 0 2px 0 4px;
  }

  .tool-btn {
    margin-bottom: 2px;
    flex-shrink: 0;
  }

  .tool-btn .icon-base {
    width: 18px;
    height: 18px;
  }

  .post-length-footer {
    display: flex;
    justify-content: flex-end;
    padding: 0 4px;
  }

  .post-length {
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .post-length.exceeded {
    color: var(--danger-color);
    font-weight: 600;
  }
</style>
