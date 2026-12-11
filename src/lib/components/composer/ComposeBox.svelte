<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { msg, fmt } from '$lib/i18n.svelte';
  import { settingsStore } from '$lib/settingsStore.svelte';
  import { type FeedItem, getDisplayName } from '$lib/bsky';
  import { feedStore } from '$lib/feedStore.svelte';
  import { setSkipBlurScroll } from '$lib/windowState';
  import { slide, fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import {
    MAX_IMAGES,
    type AttachedImage,
    appendAttachedImages,
    removeAttachedImageAt,
    clearAttachedImages,
  } from '$lib/media/imageAttachment';
  import {
    type AttachedVideo,
    type ClassifiedMediaFiles,
    createAttachedVideo,
    clearAttachedVideo,
    classifyMediaFiles,
    classifyDropMediaFiles,
    classifyClipboardMediaFiles,
  } from '$lib/media/mediaAttachment';
  import ImageAttachmentBar from './ImageAttachmentBar.svelte';
  import VideoAttachmentBar from './VideoAttachmentBar.svelte';
  import { createComposeExecutor, isEnterSubmitKey } from '$lib/composerSubmit';

  const executeComposePost = createComposeExecutor();

  // ==========================================
  // Types & Interfaces
  // ==========================================
  export type TargetReplyType = 'reply' | 'user_reply' | 'quote';

  export interface ComposeTarget {
    type: TargetReplyType;
    item: FeedItem;
  }

  let {
    composeTarget = null,
    tags = [],
    onCancel,
    onMoveToTimeline,
    onRemoveTag,
  }: {
    composeTarget: ComposeTarget | null;
    tags: string[];
    onCancel: () => void;
    onMoveToTimeline: () => Promise<void> | void;
    onRemoveTag: (tag: string) => void;
  } = $props();

  // ==========================================
  // State & References
  // ==========================================

  let postContent = $state('');
  let isPosting = $state(false);
  let attachedImages = $state<AttachedImage[]>([]);
  let attachedVideo = $state<AttachedVideo | null>(null);
  let nsfw = $state(false);

  let textareaElem = $state<HTMLTextAreaElement | null>(null);
  let fileInputElem = $state<HTMLInputElement | null>(null);

  let placeholder = $derived(
    [
      settingsStore.enterToSend ? msg.composerPlaceholderEnter : msg.composerPlaceholderNormal,
      ...(
        composeTarget
          ? [msg.composerPlaceholderEsc]
          : settingsStore.shortcutLatestReply
            ? [fmt(msg.composerPlaceholderAltR, { shortcut: settingsStore.shortcutLatestReply })]
            : []
      ),
    ].join(' / ')
  );

  const targetAuthor = $derived(composeTarget?.item?.post?.author || composeTarget?.item?.actor || {});

  // ==========================================
  // Content & Length Helpers
  // ==========================================

  /** Combine post content and active tags into a single string */
  function buildFullContent(content: string, currentTags: string[]): string {
    if (!currentTags || currentTags.length === 0) return content;
    return content ? `${content} ${currentTags.join(' ')}` : currentTags.join(' ');
  }

  // Calculate total content including appended tags reactively
  let totalContent = $derived(buildFullContent(postContent, tags));

  // Count graphemes accurately for Bluesky 300-grapheme limit
  let postLength = $derived(
    [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(totalContent)].length
  );

  export function hasInput() {
    return !!postContent || attachedImages.length > 0 || !!attachedVideo;
  }

  // ==========================================
  // Lifecycle & Focus Helpers
  // ==========================================

  export function focusTextarea() {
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
    attachedVideo = clearAttachedVideo(attachedVideo);
  });

  // ==========================================
  // Media Handling (Select, Drop, Paste, Remove)
  // ==========================================

  async function applyClassifiedMedia(classified: ClassifiedMediaFiles): Promise<boolean> {
    if (classified.kind === 'video') {
      attachedImages = clearAttachedImages(attachedImages);
      attachedVideo = clearAttachedVideo(attachedVideo);
      attachedVideo = await createAttachedVideo(classified.videoFile);
      return true;
    }

    if (classified.kind === 'images') {
      attachedVideo = clearAttachedVideo(attachedVideo);
      attachedImages = appendAttachedImages(attachedImages, classified.imageFiles, MAX_IMAGES);
      return true;
    }

    return false;
  }

  async function handleFileSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    if (!input.files) return;
    await applyClassifiedMedia(classifyMediaFiles(input.files));
    input.value = '';
  }

  export async function handleDrop(e: DragEvent) {
    e.preventDefault();
    await applyClassifiedMedia(classifyDropMediaFiles(e));
  }

  async function handlePaste(e: ClipboardEvent) {
    const classified = classifyClipboardMediaFiles(e);
    if (classified.kind !== 'none') {
      e.preventDefault();
      await applyClassifiedMedia(classified);
    }
  }

  function removeImage(index: number) {
    attachedImages = removeAttachedImageAt(attachedImages, index);
  }

  function removeVideo() {
    attachedVideo = clearAttachedVideo(attachedVideo);
  }

  // ==========================================
  // Post Submission & Key Events
  // ==========================================

  async function handlePost() {
    await executeComposePost({
      content: postContent,
      tags,
      composeTarget,
      targetAuthor,
      attachedImages,
      attachedVideo,
      nsfw,
      isEmpty: !postContent.trim() && attachedImages.length === 0 && !attachedVideo,
      onSetPosting: (v) => {
        isPosting = v;
      },
      onResetState: (cleared) => {
        attachedImages = cleared.images;
        attachedVideo = cleared.video;
        postContent = '';
        nsfw = false;
        autoResize();
        onCancel?.();
      },
    });
  }

  function handleKeydown(e: KeyboardEvent) {
    if (isEnterSubmitKey(e)) {
      handlePost();
      return;
    }

    if (e.key === 'Escape') {
      if (composeTarget) {
        e.preventDefault();
        onCancel?.();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      if (!textareaElem) return;
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        return;
      }

      const startPos = textareaElem.selectionStart;
      const text = textareaElem.value;
      const textAfterCursor = text.slice(startPos);

      if (!textAfterCursor.includes('\n')) {
        requestAnimationFrame(() => {
          if (!textareaElem) return;
          const endPos = textareaElem.selectionStart;
          if (startPos === endPos) {
            onMoveToTimeline();
          }
        });
      }
      return;
    }
  }

  // ==========================================
  // Derived Preview Data
  // ==========================================

  let previewData = $derived.by(() => {
    if (!composeTarget) return null;
    const post = composeTarget.item.post;
    const authorName = getDisplayName(targetAuthor);
    const avatarUrl = targetAuthor.avatar;
    const textSnippet = (composeTarget.type !== 'user_reply' && post?.record?.text) || '';

    let title = '';
    if (composeTarget.type === 'reply') title = fmt(msg.composerBannerReply, { authorName });
    else if (composeTarget.type === 'user_reply') title = fmt(msg.composerBannerUserReply, { authorName });
    else if (composeTarget.type === 'quote') title = fmt(msg.composerBannerQuote, { authorName });

    const isNotMutualFollow =
      targetAuthor.did !== feedStore.myDid &&
      composeTarget.type !== 'quote' &&
      targetAuthor.viewer &&
      (!targetAuthor.viewer.following || !targetAuthor.viewer.followedBy);

    return {
      title,
      avatarUrl,
      textSnippet: textSnippet ? `${textSnippet.slice(0, 40)}...` : '',
      isNotMutualFollow,
    };
  });
</script>

<section class="compose-box">
  {#if composeTarget && previewData}
    <div out:slide={{ duration: 130, delay: 120, ease: cubicOut }}>
      <div
        class="target-banner"
        class:warning={previewData.isNotMutualFollow}
        in:fly={{ x: -50, duration: 120, delay: 80, ease: cubicOut }}
        out:fly={{ x: -50, duration: 120, ease: cubicOut }}
      >
        <div class="target-left">
          {#if previewData.avatarUrl}
            <img src={previewData.avatarUrl} class="target-avatar" alt="avatar" />
          {:else}
            <div class="target-avatar-fallback"></div>
          {/if}
          <div class="target-meta">
            <span class="target-title">
              {#if previewData.isNotMutualFollow}
                <span class="icon-base icon-not-mutual" title={msg.composerBannerNotMutual}></span>
              {/if}
              {previewData.title}
            </span>
            {#if previewData.textSnippet}
              <span class="target-snippet">{previewData.textSnippet}</span>
            {/if}
          </div>
        </div>
        <button type="button" class="cancel-btn" onclick={onCancel} title={msg.composerCancel}>
          <span class="icon-base icon-close" style="width: 16px; height: 16px;"></span>
        </button>
      </div>
    </div>
  {/if}

  <!-- Render attached image or video previews above the input area -->
  <ImageAttachmentBar
    images={attachedImages}
    bind:nsfw
    onRemove={removeImage}
  />

  <VideoAttachmentBar
    video={attachedVideo}
    disabled={isPosting}
    onRemove={removeVideo}
  />

  {#if tags.length !== 0}
    <div class="tag-container">
      {#each tags as tag}
        <button
          type="button"
          class="tool-btn tag"
          title={`${tag}\n${msg.composerRemoveTag}`}
          onclick={() => {
            onRemoveTag(tag);
          }}
        >{tag}</button>
      {/each}
    </div>
  {/if}

  <div class="compose-input-container">
    <div class="left-side">
      <textarea
        bind:this={textareaElem}
        bind:value={postContent}
        oninput={autoResize}
        onkeydown={handleKeydown}
        onpaste={handlePaste}
        {placeholder}
        rows="1"
        disabled={isPosting}
      ></textarea>

      {#if postLength > 200}
        <div class="post-length-footer">
          <div class="post-length" class:exceeded={postLength > 300}>
            {postLength}/300
          </div>
        </div>
      {/if}
    </div>
    <button
      type="button"
      class="tool-btn"
      onclick={() => {
        setSkipBlurScroll();
        fileInputElem?.click();
      }}
      title={msg.composerSelectImage}
      disabled={isPosting || attachedImages.length >= MAX_IMAGES}
    ><span class="icon-base icon-image"></span></button>
    <input
      type="file"
      accept="image/*,video/mp4"
      multiple
      bind:this={fileInputElem}
      onchange={handleFileSelect}
      style="display: none;"
    />
  </div>
</section>

<style>
  .compose-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    border-bottom: 1px solid var(--border-color);
  }

  .target-banner {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 10px;
    font-size: 12px;
    color: var(--text-muted);
    background: color-mix(in srgb, var(--text-main) 5%, var(--bg-card));
    border-radius: 6px;
    border-left: 3px solid var(--accent-color);
    gap: 8px;
  }
  .target-banner.warning {
    border-left-color: var(--text-muted);
  }
  .target-left {
    display: flex;
    align-items: center;
    gap: 8px;
    overflow: hidden;
  }
  .target-avatar {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .target-avatar-fallback {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--border-input);
    flex-shrink: 0;
  }
  .target-meta {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .target-title {
    font-weight: 600;
    color: var(--text-main);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .target-snippet {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-muted);
    font-size: 11px;
  }
  .cancel-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px;
    border-radius: 4px;
    transition: background-color 0.2s, color 0.2s;
    flex-shrink: 0;
  }
  .cancel-btn:hover {
    background-color: var(--bg-gray-hover);
    color: var(--text-main);
  }

  .compose-input-container {
    display: flex;
    gap: 8px;
    align-items: flex-end;
  }

  .left-side {
    flex: 1;
  }
  textarea {
    resize: none;
    overflow-y: hidden;
    box-sizing: border-box;
    background: transparent;
    border: none;
    color: var(--text-main);
    outline: none;
    font-family: inherit;
    font-size: 0.95em;
    line-height: 1.5;
    padding: 4px 0;
    min-height: calc(1.4em + 4px);
    max-height: 120px;
  }

  textarea::placeholder {
    color: var(--text-muted);
    opacity: 0.7;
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

  .tool-btn {
    margin-bottom: 2px;
  }

  .tool-btn .icon-base {
    width: 18px;
    height: 18px;
  }

  .tag-container {
    display: flex;
    gap: 4px;
    flex-direction: row;
  }

  .tool-btn.tag {
    display: inline-block;
    font-size: 0.8rem;
    color: var(--accent-color);
    background-color: var(--bg-input);
    padding: 2px 8px;
    max-width: 8em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tag:hover, .tag:focus {
    background-color: var(--bg-btn-hover);
  }
</style>
