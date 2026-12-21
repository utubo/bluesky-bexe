<script lang="ts">
  import { msg } from '$lib/i18n.svelte';
  import {
    settingsStore,
    DEFAULT_POST_ACTION_ITEMS,
    type CustomizablePostActionId,
  } from '$lib/settingsStore.svelte';
  import {
    getPostLikes,
    getPostReposts,
    getDisplayName,
    type FeedItem,
    type Author,
  } from '$lib/bsky';

  let {
    item,
    actions,
    onReply,
    onOpenThread,
  }: {
    item: FeedItem;
    actions: {
      isLiked: boolean;
      isReposted: boolean;
      isBookmarked: boolean;
      toggleLike: () => Promise<void>;
      toggleRepost: () => Promise<void>;
      toggleBookmark: () => Promise<void>;
      viewQuotes: () => Promise<void> | void;
      quote: () => Promise<void> | void;
      showContextMenu: (e: MouseEvent) => Promise<void>;
    };
    onReply?: (item: FeedItem) => void;
    onOpenThread?: (item: FeedItem) => void;
  } = $props();

  // Local interaction states for action buttons
  let isLiking = $state(false);
  let isReposting = $state(false);
  let isBookmarking = $state(false);
  let isTranslating = $state(false);
  let likeActors = $state('');
  let repostActors = $state('');

  const post = $derived(item?.post);
  const replyCount = $derived(post?.replyCount ?? 0);
  const likeCount = $derived(post?.likeCount ?? 0);
  const repostCount = $derived(post?.repostCount ?? 0);
  const quoteCount = $derived(post?.quoteCount ?? 0);

  // Ordered customizable buttons; empty array renders fixed 'more' only
  const actionIds = $derived<CustomizablePostActionId[]>(
    settingsStore.postActionItems ?? DEFAULT_POST_ACTION_ITEMS
  );
  const showCounts = $derived(settingsStore.showPostActionCounts);

  function createCountTooltip(actors: Author[], count: number): string {
    if (!actors || !count) return '';
    const csv = actors.map((actor) => getDisplayName(actor)).join(', ');
    return csv + (actors.length < count ? '...' : '');
  }

  async function handleLikeClick(e: MouseEvent) {
    e.stopPropagation();
    if (isLiking) return;
    isLiking = true;
    try {
      await actions.toggleLike();
    } finally {
      isLiking = false;
    }
  }

  async function handleRepostClick(e: MouseEvent) {
    e.stopPropagation();
    if (isReposting) return;
    isReposting = true;
    try {
      await actions.toggleRepost();
    } finally {
      isReposting = false;
    }
  }

  async function handleBookmarkClick(e: MouseEvent) {
    e.stopPropagation();
    if (isBookmarking) return;
    isBookmarking = true;
    try {
      await actions.toggleBookmark();
    } finally {
      isBookmarking = false;
    }
  }

  async function handleTranslateClick(e: MouseEvent) {
    e.stopPropagation();
    if (isTranslating) return;
    isTranslating = true;
    try {
      await actions.translate();
    } finally {
      isTranslating = false;
    }
  }

  async function getLikeActors() {
    if (!likeCount || likeActors || !post?.uri) return;
    try {
      const likes = await getPostLikes(post.uri);
      likeActors = createCountTooltip(
        likes?.map((like: FeedItem) => like.actor),
        likeCount
      );
    } catch (e) {
      console.error(e);
    }
  }

  async function getRepostActors() {
    if (!repostCount || repostActors || !post?.uri) return;
    try {
      const reposts = await getPostReposts(post.uri);
      repostActors = createCountTooltip(reposts, repostCount);
    } catch (e) {
      console.error(e);
    }
  }
</script>

{#if actionIds.length}
  <div class="post-actions" tabindex="-1">
    <div class="post-action-items">
      {#each actionIds as actionId (actionId)}
        {#if actionId === 'thread'}
          <div
            class="action-item"
            onclick={() => { onOpenThread?.(item); }}
          >
            <span
              class="tool-btn action-item-icon"
              title={msg.menuOpenThread}
            >
              <span class="icon-base icon-thread no-active"></span>
            </span>
            {#if showCounts && replyCount > 0}
              <span class="action-item-count">{replyCount}</span>
            {/if}
          </div>
        {:else if actionId === 'reply'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon"
              title={msg.menuReply}
              onclick={() => { onReply?.(item); }}
            >
              <span class="icon-base icon-reply no-active"></span>
            </span>
            {#if showCounts && (replyCount > 0 || item.continuedUp)}
              <span
                class="tool-btn action-item-count"
                title={msg.menuOpenThread}
                onclick={() => onOpenThread?.(item)}
              >{replyCount || '-'}</span>
            {/if}
          </div>
        {:else if actionId === 'repost'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon"
              onclick={handleRepostClick}
              title={msg.menuRepost}
            >
              <span
                class="icon-base icon-repost"
                class:no-active={!actions.isReposted}
                class:coin-spin={isReposting}
              ></span>
            </span>
            {#if showCounts && repostCount > 0}
              <span
                class="tool-btn action-item-count not-highlight"
                onclick={getRepostActors}
              >
                {repostCount}
                {#if !!repostActors}
                  <span class="tooltip-count">
                    <span class="icon-base icon-repost"></span>
                    {repostActors}
                  </span>
                {/if}
              </span>
            {/if}
            {#if showCounts && quoteCount > 0 && !actionIds.includes('quote') }
              <span
                class="tool-btn action-item-count"
                onclick={actions.viewQuotes}
                title={msg.menuViewQuotes}
              >
                ({quoteCount})
              </span>
            {/if}
          </div>
        {:else if actionId === 'quote'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon"
              onclick={actions.quote}
              title={msg.menuQuote}
            >
              <span
                class="icon-base icon-quote"
                class:no-active={true}
              ></span>
            </span>
            {#if showCounts && quoteCount > 0}
              <span
                class="tool-btn action-item-count"
                onclick={actions.viewQuotes}
                title={msg.menuViewQuotes}
              >{quoteCount}</span>
            {/if}
          </div>
        {:else if actionId === 'like'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon"
              onclick={handleLikeClick}
              title={msg.menuLike}
            >
              <span
                class="icon-base icon-like"
                class:no-active={!actions.isLiked}
                class:coin-spin={isLiking}
              ></span>
            </span>
            {#if showCounts && likeCount > 0}
              <span
                class="tool-btn action-item-count not-highlight"
                onclick={getLikeActors}
              >
                {likeCount}
                {#if !!likeActors}
                  <span class="tooltip-count">
                    <span class="icon-base icon-like"></span>
                    {likeActors}
                  </span>
                {/if}
              </span>
            {/if}
          </div>
        {:else if actionId === 'bookmark'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon bookmark-status"
              onclick={handleBookmarkClick}
              title={msg.menuBookmark}
            >
              <span
                class="icon-base icon-bookmark"
                class:no-active={!actions.isBookmarked}
                class:coin-spin={isBookmarking}
              ></span>
            </span>
          </div>
        {:else if actionId === 'translate'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon"
              title={msg.menuTranslate}
              onclick={handleTranslateClick}
            >
            <span
              class="icon-base icon-translate no-active"
              class:coin-spin={isTranslating}
            ></span>
            </span>
          </div>
        {:else if actionId === 'open_post_web'}
          <div class="action-item">
            <span
              class="tool-btn action-item-icon"
              title={msg.menuOpenPostWeb}
              onclick={() => { actions?.openPostWeb?.(); }}
            >
              <span class="icon-base icon-web no-active"></span>
            </span>
          </div>
        {/if}
      {/each}

      <!-- Fixed 'more' action button -->
      <span
        class="tool-btn action-item post-more-btn"
        onclick={async (e) => { await actions.showContextMenu(e); }}
        title={msg.menuMoreActions}
      >
        <span class="icon-base icon-more no-active post-more-btn"></span>
      </span>
    </div>
  </div>
{/if}

<style>
  .post-actions {
    display: none;
  }

  .post-action-items {
    display: inline-flex;
    justify-content: space-between;
    align-items: center;
    color: var(--text-muted);
    font-size: var(--font-md);
    margin: 5px 0 4px -5px;
    z-index: 2;
    position: relative;
    pointer-events: auto;
    min-width: max(80%, min(calc(100% - 5px), 300px));
  }
  :global(.focus) .post-action-items {
    margin-left: 0;
  }

  .action-item {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-xs);
    transition: var(--trans-bc);
    position: relative;
    z-index: 3;
    margin: -6px 0;
    border-radius: 9999px;
    line-height: 1;
    flex-shrink: 0;
    align-items: end;
  }

  .post-more-btn {
    min-width: 0;
  }

  .action-item-icon {
    cursor: pointer;
    border-radius: 50%;
  }

  .action-item-count {
    cursor: pointer;
    margin-left: -10px;
    margin-top: -1px;
    padding: var(--sp-md);
  }

  .not-highlight {
    background: transparent !important;
  }

  .tooltip-count {
    display: none;
    position: absolute;
    bottom: 100%;
    left: 50%;
    transform: translateX(-50%);
    background: var(--bg-card);
    border: 1px solid var(--border-color);
    border-radius: var(--rad-lg);
    box-shadow: var(--box-shadow);
    padding: 3px 10px;
    font-size: var(--font-md);
    color: var(--text-main);
    white-space: nowrap;
    z-index: 9999;
    pointer-events: none;
    max-width: 250px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tooltip-count > .icon-base {
    width: var(--icon-xs);
    height: var(--icon-xs);
  }

  .action-item-count:hover .tooltip-count {
    display: inline-block;
  }

  :global(.card.post.always-rich:has(.media-items)) .post-actions,
  :global(.card.post.expanded) .post-actions,
  :global(.card.post.focus) .post-actions {
    display: flex;
    justify-content: center;
  }
</style>
