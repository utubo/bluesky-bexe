import { settingsStore } from '$lib/settingsStore.svelte';
import {
  type Feed,
  type FeedItem,
  toFeed,
  getTimeline,
  getMentions,
  getAuthorFeed,
  getActorLikes,
  getBookmarks,
  getNotifications,
  searchPosts,
  feedPosts,
  listPosts,
  getQuotes,
  getPostThread,
  deletePost
} from '$lib/bsky';
import { safely } from '$lib/errorStore.svelte';
import { toast } from '$lib/toast.svelte';
import type { PostRef, MyFeed } from '$lib/bsky';

export type TabType =
  'timeline' |
  'mentions' |
  'likes' |
  'bookmarks' |
  'notifications' |
  'user_posts' |
  'thread' |
  'quotes' |
  'search' |
  'feed' |
  'settings';

export interface Author {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
}

type ThreadNode = FeedItem & {
  replies: ThreadNode[];
  rootUri?: string;
  hasRootGap?: boolean;
};

interface FeedState {
  posts: FeedItem[];
  cursor: string | undefined;
  lastFetched: number;
  polling?: boolean;
  refreshOnSwitch?: boolean;
}

interface QueueItem {
  item: FeedItem;
  setter: (posts: FeedItem[]) => void;
  tabKey: TabType;
  immediate: boolean;
}

interface Target {
  tab: TabType;
  key: string;
  feed?: MyFeed;
  author?: Author;
  feedItem?: FeedItem;
}

export const NO_TARGET: Target = {
  tab: 'timeline', key: ''
}

interface FeedHistoryEntry {
  activeTab: TabType;
  target: Target;
  feed: FeedState;
}

/** Queue recheck interval in milliseconds (5 seconds) */
const QUEUE_RECHECK_MSEC = 5000;
/** Maximum number of posts to cache per tab */
const MAX_POSTS = 1000;
/** Maximum number of posts to check for metric updates (likes, reposts, etc.) */
const POLL_UPDATE_LIMIT = 50;
/** Thread fetch depth */
const THREAD_DEPTH = 20;
/** Thread parent height */
const THREAD_PARENT_HEIGHT = 8;

const FETCH_MY_POST_RETRIES = 3;
const FETCH_MY_POST_DELAY = 300;

class FeedStore {
  myDid = '';
  activeTab = $state<TabType>('timeline');
  isFeedLoading = $state(false);
  isLoadingMore = $state(false);
  target = $state(NO_TARGET);

  feeds = $state<Record<TabType, FeedState>>({
    timeline: { posts: [], cursor: undefined, lastFetched: 0 },
    mentions: { posts: [], cursor: undefined, lastFetched: 0, refreshOnSwitch: true },
    likes: { posts: [], cursor: undefined, lastFetched: 0, refreshOnSwitch: true },
    bookmarks: { posts: [], cursor: undefined, lastFetched: 0, refreshOnSwitch: true },
    notifications: { posts: [], cursor: undefined, lastFetched: 0, refreshOnSwitch: true },
    user_posts: { posts: [], cursor: undefined, lastFetched: 0, polling: true },
    thread: { posts: [], cursor: undefined, lastFetched: 0, polling: true },
    quotes: { posts: [], cursor: undefined, lastFetched: 0, polling: true },
    search: { posts: [], cursor: undefined, lastFetched: 0, polling: true },
    feed: { posts: [], cursor: undefined, lastFetched: 0, polling: true },
    settings: { posts: [], cursor: undefined, lastFetched: 0 }
  });

  private rawMentions = $state<FeedItem[]>([]);

  // Queue and polling state
  private pollTimer = $state<ReturnType<typeof setTimeout> | null>(null);
  private insertQueue: QueueItem[] = [];
  private isProcessingQueue = false;
  private pollingErrorNotified = false;

  // Callbacks
  private onNewMention = () => {};

  private latestMentionUri: string | null = null;

  private get pollIntervalMsec() {
    return settingsStore.updateDelayInterval ?? 45000;
  }

  /** Returns the post list for the currently active tab */
  get currentPosts() {
    return !this.isFeedLoading && this.feeds[this.activeTab]?.posts || [];
  }

  snapshotHistoryEntry(): FeedHistoryEntry {
    return {
      activeTab: this.activeTab,
      feed: Object.assign({}, this.feeds[this.activeTab]),
      target: Object.assign({}, this.target),
    };
  }

  applyHistoryEntry(history: FeedHistoryEntry) {
    this.activeTab = history.activeTab;
    Object.assign(this.feeds[history.activeTab], history.feed);
    Object.assign(this.target, history.target);
  }

  // ==========================================
  // Initialization & Tab Control
  // ==========================================

  init(did: string, _onNewMention: () => void) {
    this.myDid = did;
    this.onNewMention = _onNewMention;
  }

  /** Loads initial data upon application startup */
  async loadInitialData() {
    this.isFeedLoading = true;
    this.resetCurrentPosts('timeline');
    const res = await safely(getTimeline);
    this.feeds.timeline.cursor = res?.cursor;
    this.feeds.timeline.posts = this.filterUnique(res?.feed || [], []);
    this.isFeedLoading = false;
    this.loadBackgroundInitialData();
  }

  async loadMore() {
    const tabState = this.feeds[this.activeTab];
    if (this.isFeedLoading || this.isLoadingMore || !tabState) return;
    this.isLoadingMore = true;
    await safely(async () => {
      const res = await safely(() => this.fetchActiveTab(tabState.cursor));
      if (!res?.feed) {
        // nop
      } else if (this.activeTab === 'mentions') {
        this.applyMentionsUpdate(res.feed, res.cursor);
      } else {
        tabState.cursor = res.cursor;
        const uniqueItems = this.filterUnique(res.feed, tabState.posts);
        tabState.posts = [...tabState.posts, ...uniqueItems];
      }
    });
    this.isLoadingMore = false;
  }

  resetCurrentPosts(tab: TabType) {
    Object.assign(this.feeds[tab], { posts: [], cursor: undefined, lastFetched: 0 });
  }

  // ==========================================
  // Background & Tab Switching
  // ==========================================

  private async loadBackgroundInitialData() {
    const [mentionsRes, likesRes, bookmarksRes, notificationsRes] = await Promise.all([
      safely(async () => getMentions()),
      safely(() => getActorLikes(this.myDid)),
      safely(() => getBookmarks()),
      safely(() => getNotifications()),
    ]);
    if (mentionsRes) {
      this.latestMentionUri = this.getLatestMentionUri(mentionsRes.feed);
      this.applyMentionsUpdate(mentionsRes.feed, mentionsRes.cursor);
    }
    this.feeds.likes.posts = this.filterUnique(likesRes?.feed || [], []);
    this.feeds.likes.cursor = likesRes?.cursor;
    this.feeds.bookmarks.posts = this.filterUnique(bookmarksRes?.feed || [], []);
    this.feeds.bookmarks.cursor = bookmarksRes?.cursor;
    this.feeds.notifications.posts = this.filterUniqueCid(notificationsRes?.feed || [], []);
    this.feeds.notifications.cursor = notificationsRes?.cursor;
  }

  async switchTab(tab: TabType) {
    this.activeTab = tab;
    const tabState = this.feeds[tab];

    if (tab === 'timeline' && tabState.posts.length === 0) {
      const res = await safely(getTimeline);
      tabState.posts = this.filterUnique(res?.feed || [], []);
    } else if (tabState.refreshOnSwitch) {
      const now = Date.now();
      const isStale = (now - tabState.lastFetched) > settingsStore.updateDelayInterval;
      if (tabState.posts.length === 0 || isStale) {
        const res = await safely(() => this.fetchActiveTab());
        const feed = res?.feed || [];
        if (tab === 'mentions') {
          this.applyMentionsUpdate(feed);
        } else {
          this.updateMetrics(tabState.posts, feed);
          const newItems = this.filterUnique(feed, tabState.posts);
          tabState.posts = [...newItems, ...tabState.posts];
          tabState.lastFetched = Date.now();
        }
      }
    }
  }

  // ==========================================
  // Polling & Background Updates
  // ==========================================

  startPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      this.pollTimeline();
      this.pollMentions();
      if (this.feeds[this.activeTab].polling) {
        this.pollGenericTab(this.activeTab, () => this.fetchActiveTab());
      }
    }, this.pollIntervalMsec);
  }

  stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }

  private async pollGenericTab(tabKey: TabType, fetchFn: () => Promise<Feed>) {
    try {
      const res = await safely(fetchFn);
      this.pollingErrorNotified = false;
      const latestPosts = res?.feed || [];
      if (latestPosts.length === 0) return;

      const tabState = this.feeds[tabKey];
      this.updateMetrics(tabState.posts, latestPosts);
      this.handleNewItems(latestPosts, tabState.posts, (p) => { tabState.posts = p; }, tabKey);
    } catch (err) {
      console.error(`${tabKey} polling error:`, err);
      if (!this.pollingErrorNotified) {
        this.pollingErrorNotified = true;
        toast.showError(err?.message || msg.serverStatusNetworkError);
      }
    }
  }

  private async pollTimeline() {
    await this.pollGenericTab('timeline', () => getTimeline());
  }

  private async pollMentions() {
    try {
      const res = await getMentions();
      if (!res?.feed?.length) return;

      const newLatestUri = this.getLatestMentionUri(res.feed);
      let hasNew = false;
      if (newLatestUri) {
        hasNew = this.latestMentionUri !== newLatestUri;
        this.latestMentionUri = newLatestUri;
      }

      this.applyMentionsUpdate(res.feed);

      if (hasNew && this.activeTab !== 'mentions') {
        this.onNewMention();
      }
    } catch (err) {
      console.error("Mentions polling error:", err);
    }
  }

  private getLatestMentionUri(feed: FeedItem[]): string | null {
      const withoutOwnPosts = feed.filter(item => {
        const authorDid = item.post?.author?.did;
        return authorDid !== this.myDid;
      });
      if (withoutOwnPosts.length === 0) {
        return null;
      }
      const getTimestamp = (item: FeedItem) => {
        return item?.post.record?.createdAt || item?.post.indexedAt || '';
      };
      const sortedOtherPosts = [...withoutOwnPosts].sort((a, b) => {
        return getTimestamp(b).localeCompare(getTimestamp(a));
      });
      const latest = sortedOtherPosts[0];
      const latestUri = latest?.post?.uri || latest?.uri;
      return latestUri;
  }

  /** Unified cache invalidation helper */
  invalidateCache(tab: TabType) {
    if (this.feeds[tab]) {
      this.feeds[tab].lastFetched = 0;
    }
  }

  // ==========================================
  // Queue & Insert Management
  // ==========================================

  async fetchAndAddMyLatestPost(
    myDid: string,
    myPost: PostRef,
    options?: { requireEmbed?: boolean; maxRetries?: number; delayMs?: number }
  ): Promise<boolean> {
    const multiplier = options?.requireEmbed ? 2 : 1;
    const maxRetries = options?.maxRetries ?? FETCH_MY_POST_RETRIES * multiplier;
    const delayMs = options?.delayMs ?? FETCH_MY_POST_DELAY * multiplier;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = await getAuthorFeed(myDid, undefined, 5);
        const matchedPost = res.feed.find((item: FeedItem) => {
          const uri = item?.post?.uri;
          return uri === myPost.uri;
        });
        if (matchedPost) {
          // Wait for embed indexing on video/GIF posts before inserting immediately.
          if (!options?.requireEmbed || matchedPost.post?.embed) {
            this.addPostImmediately(matchedPost);
            return true;
          }
        }
      } catch (e) {
        console.warn(`Attempt ${attempt} failed to fetch posted item, retrying...`, e);
      }
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    return false;
  }

  addPostImmediately(newItem: FeedItem) {
    if (!newItem) return;
    const newUri = newItem?.post?.uri || newItem?.uri;
    if (!newUri) return;

    const currentTab = this.activeTab;
    const tabState = this.feeds[currentTab];
    if (!tabState) return;

    if (currentTab === 'mentions') {
      if (settingsStore.enableProcessMentions) {
        this.applyMentionsUpdate([newItem]);
      } else {
        this.invalidateCache('mentions');
      }
      return;
    }

    this.insertQueue.push({
      item: newItem,
      setter: (p: FeedItem[]) => { tabState.posts = p; },
      tabKey: currentTab,
      immediate: true
    });
    this.processQueue();
  }

  private handleNewItems(
    latestPosts: FeedItem[],
    existingPosts: FeedItem[],
    setter: (newPosts: FeedItem[]) => void,
    tabKey: TabType
  ) {
    if (!Array.isArray(latestPosts) || latestPosts.length === 0) return;

    if (existingPosts.length === 0) {
      setter(this.filterUnique(latestPosts, []));
      return;
    }

    const topUri = existingPosts[0]?.post?.uri || existingPosts[0]?.uri;
    const topIndex = latestPosts.findIndex((item: FeedItem) => item?.post?.uri === topUri);

    let newItems: FeedItem[] = [];
    if (topIndex > 0) {
      newItems = latestPosts.slice(0, topIndex);
    } else if (topIndex === -1 && latestPosts.length > 0) {
      newItems = latestPosts.slice(0, 5);
    }

    const uniqueNewItems = this.filterUnique(newItems, existingPosts);
    if (uniqueNewItems.length > 0) {
      for (const item of uniqueNewItems) {
        this.insertQueue.push({ item, setter, tabKey, immediate: false });
      }
      this.processQueue();
    }
  }

  private async processQueue() {
    if (this.isProcessingQueue || this.insertQueue.length === 0) return;
    this.isProcessingQueue = true;

    const delay = Date.now() - this.pollIntervalMsec;
    const remaindQueue: QueueItem[] = [];
    const groupMap = new Map<TabType, { items: FeedItem[], setter: Function }>();

    try {
      for (const queueItem of this.insertQueue) {
        const { item, setter, tabKey, immediate } = queueItem;

        if (!immediate) {
          const itemTimeStr = item?.post?.indexedAt;
          const timestamp = itemTimeStr ? new Date(itemTimeStr).getTime() : 0;
          if (timestamp && delay < timestamp) {
            remaindQueue.push(queueItem);
            continue;
          }
        }

        if (!groupMap.has(tabKey)) {
          groupMap.set(tabKey, { items: [], setter });
        }
        groupMap.get(tabKey)!.items.push(item);
      }

      for (const [tabKey, data] of groupMap.entries()) {
        const tabState = this.feeds[tabKey];
        const currentArray = tabState ? tabState.posts : [];
        const combined = this.filterUnique([...data.items, ...currentArray], []).slice(0, MAX_POSTS);
        data.setter(combined);
      }

      this.insertQueue = remaindQueue;
    } finally {
      this.isProcessingQueue = false;
      if (this.insertQueue.length > 0) {
        setTimeout(() => this.processQueue(), QUEUE_RECHECK_MSEC);
      }
    }
  }

  // ==========================================
  // Navigation & Actions
  // ==========================================

  async openTarget(item: Target) {
    if (!item) return;
    if (this.target?.tab !== item.tab || this.target?.key !== item.key) {
      this.isFeedLoading = true;
      this.resetCurrentPosts(item.tab);
      Object.assign(this.target, item);
    }
    this.activeTab = item.tab;
    const tabState = this.feeds[item.tab];
    const res = await safely(() => this.fetchActiveTab());
    tabState.posts = res?.feed || [];
    tabState.cursor = res?.cursor;
    this.isFeedLoading = false;
  }

  async openThread(item: FeedItem) {
    this.openTarget({ tab: 'thread', key: item?.post?.uri });
  }

  async viewQuotes(item: FeedItem) {
    this.openTarget({ tab: 'quotes', key: item?.post?.uri });
  }

  async selectUser(author: Author) {
    this.openTarget({ tab: 'user_posts', key: author.handle, author });
  }

  async search(query: string) {
    if (!query.trim()) return;
    this.openTarget({ tab: 'search', key: query });
  }

  async feed(feed: MyFeed) {
    if (!feed) return;
    this.openTarget({ tab: 'feed', key: feed.uri, feed });
  }

  async fetchActiveTab(cursor?: string): Promise<Feed> {
    switch (this.activeTab) {
      case 'timeline': return getTimeline(cursor);
      case 'likes': return getActorLikes(this.myDid, cursor);
      case 'bookmarks': return getBookmarks(cursor);
      case 'notifications': return getNotifications(cursor);
      case 'search': return searchPosts(this.target.key, cursor);
      case 'quotes': return getQuotes(this.target.key);
      case 'thread': return this.fetchFlattenThread();
      case 'mentions': return getMentions(cursor);
      case 'user_posts':
        if (this.target.author?.handle) {
          return getAuthorFeed(this.target.author.handle, cursor);
        } else {
          break;
        }
      case 'feed':
        if (this.target.feed?.type === 'feed') {
          return feedPosts(this.target.key, cursor);
        } else if (this.target.feed?.type === 'list') {
          return listPosts(this.target.key, cursor);
        } else {
          break;
        }
    }
    return { feed:[], cursor: undefined };
  }

  private async fetchFlattenThread(): Promise<Feed> {
    const thread = await getPostThread(
      this.target!.key,
      THREAD_DEPTH,
      THREAD_PARENT_HEIGHT
    );
    return toFeed(this.flattenThread(thread), '');
  }


  async deletePost(uri: string) {
    await safely(async () => {
      await deletePost(uri);
      for (const key of Object.keys(this.feeds) as TabType[]) {
        this.feeds[key].posts = this.feeds[key].posts.filter(p => p.uri !== uri);
      }
    });
  }

  // ==========================================
  // Helpers
  // ==========================================

  private updateMetrics(list: FeedItem[], latestPosts: FeedItem[]) {
    if (!Array.isArray(list) || !Array.isArray(latestPosts)) return;
    const checkLimit = Math.min(list.length, POLL_UPDATE_LIMIT);
    for (let i = 0; i < checkLimit; i++) {
      const item = list[i];
      const existingUri = item?.post?.uri;
      if (!existingUri) continue;

      const latestMatch = latestPosts.find((p: FeedItem) => (p?.post?.uri || p?.uri) === existingUri);
      const targetPost = latestMatch?.post;
      const currentPost = item?.post;

      if (targetPost && currentPost) {
        currentPost.likeCount = targetPost.likeCount;
        currentPost.repostCount = targetPost.repostCount;
        currentPost.replyCount = targetPost.replyCount;
        currentPost.editedAt = targetPost.editedAt;
        if (targetPost.record?.text && currentPost.record) {
          currentPost.record.text = targetPost.record.text;
        }
        if (targetPost.viewer) {
          currentPost.viewer = targetPost.viewer;
        }
      }
    }
  }

  private filterUnique(newItems: FeedItem[], existingPosts: FeedItem[]): FeedItem[] {
    const seenUris = new Set(existingPosts.map(p => p?.post?.uri || p?.uri).filter(Boolean));
    const filtered: FeedItem[] = [];
    for (const item of newItems) {
      const uri = item?.post?.uri;
      if (uri && !seenUris.has(uri)) {
        seenUris.add(uri);
        filtered.push(item);
      }
    }
    return filtered;
  }

  private filterUniqueCid(newItems: FeedItem[], existingPosts: FeedItem[]): FeedItem[] {
    const seenCids = new Set(existingPosts.map(p => p?.cid).filter(Boolean));
    const filtered: FeedItem[] = [];
    for (const item of newItems) {
      const cid = item.cid;
      if (cid && !seenCids.has(cid)) {
        seenCids.add(cid);
        filtered.push(item);
      }
    }
    return filtered;
  }

  private applyMentionsUpdate(incomingItems: FeedItem[], cursor?: string) {
    const tabState = this.feeds.mentions;
    if (cursor) {
      tabState.cursor = cursor;
    } else {
      tabState.lastFetched = Date.now();
    }
    if (!incomingItems || incomingItems.length === 0) {
      return;
    }
    this.updateMetrics(this.rawMentions, incomingItems);
    const uniqueItems = this.filterUnique(incomingItems, this.rawMentions);
    if (cursor) {
      this.rawMentions = [...this.rawMentions, ...uniqueItems].slice(0, MAX_POSTS);
    } else {
      this.rawMentions = [...uniqueItems, ...this.rawMentions].slice(0, MAX_POSTS);
    }
    tabState.posts = this.processMentions(this.rawMentions);
  }

private getItemTime(item: FeedItem): number {
  const raw =
    item.post?.record?.createdAt ||
    item.post?.indexedAt ||
    item.indexedAt;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

private sortRepliesChronologically(node: FeedItem & { replies?: any[] }): void {
  if (!node?.replies || node.replies.length === 0) return;

  node.replies.sort((a, b) => this.getItemTime(a) - this.getItemTime(b));

  for (const child of node.replies) {
    this.sortRepliesChronologically(child);
  }
}

private getParentUri(item: FeedItem): string | undefined {
  return item.reply?.parent?.uri || item.post?.record?.reply?.parent?.uri;
}

private getRootUri(item: FeedItem): string | undefined {
  return (item as ThreadNode).rootUri || item.post?.record?.reply?.root?.uri;
}

private hasGapBetweenPostAndRoot(
  startNode: ThreadNode,
  postByUri: Map<string, ThreadNode>
): boolean {
  const rootUri = this.getRootUri(startNode);
  if (!rootUri) return false;

  let currentUri: string | undefined = startNode.post?.uri;
  if (currentUri === rootUri) return false;

  const visited = new Set<string>();
  while (currentUri) {
    if (visited.has(currentUri)) break;
    visited.add(currentUri);

    const currentNode = postByUri.get(currentUri);
    const parentUri = currentNode
      ? this.getParentUri(currentNode)
      : undefined;

    if (!parentUri) {
      // Chain breaks before reaching the specified root URI, indicating missing intermediate posts
      return currentUri !== rootUri;
    }

    if (parentUri === rootUri) {
      // Directly connected to the root post with no missing intermediate posts
      return false;
    }

    if (!postByUri.has(parentUri)) {
      // Parent post was not fetched, indicating missing intermediate posts
      return true;
    }

    currentUri = parentUri;
  }

  return false;
}

private markGapOnRoots(
  node: ThreadNode,
  rootNode: ThreadNode,
  postByUri: Map<string, ThreadNode>
): void {
  if (this.hasGapBetweenPostAndRoot(node, postByUri)) {
    rootNode.hasRootGap = true;
  }
  for (const child of node.replies || []) {
    this.markGapOnRoots(child, rootNode, postByUri);
  }
}

private processMentions(rawMentions: FeedItem[]): FeedItem[] {
  if (!settingsStore.enableProcessMentions) {
    return rawMentions;
  }

  const postByUri = new Map<string, ThreadNode>();

  // 1. Register all posts by URI
  for (const item of rawMentions) {
    const uri = item.post?.uri;
    if (uri && !postByUri.has(uri)) {
      postByUri.set(uri, {
        ...item,
        replies: [],
      });
    }
  }

  // 2. Attach each node to its parent's replies if the parent exists in postByUri
  const childUris = new Set<string>();
  for (const [uri, node] of postByUri.entries()) {
    const parentUri = this.getParentUri(node);
    if (parentUri && parentUri !== uri && postByUri.has(parentUri)) {
      const parentNode = postByUri.get(parentUri)!;
      if (!parentNode.replies.some(r => r.post?.uri === uri)) {
        parentNode.replies.push(node);
        childUris.add(uri);
      }
    }
  }

  // 3. Collect root nodes (posts without a parent in postByUri), flag gaps to root, and sort replies chronologically
  const rootsArray: ThreadNode[] = [];
  for (const [uri, node] of postByUri.entries()) {
    if (!childUris.has(uri)) {
      node.hasRootGap = false;
      this.markGapOnRoots(node, node, postByUri);
      this.sortRepliesChronologically(node);
      rootsArray.push(node);
    }
  }

  // 4. Sort threads by their latest post timestamp descending (newest first)
  const sortedRoots = [...rootsArray].sort((a, b) => {
    const timeA = this.getLatestTimestampInTree(a);
    const timeB = this.getLatestTimestampInTree(b);
    return timeB - timeA;
  });

  // 5. Flatten thread trees and propagate root gap / latest-in-thread flags
  const flattenedItems: FeedItem[] = [];
  for (const threadRoot of sortedRoots) {
    const flattened = this.flattenThread(threadRoot, 0);
    if (flattened.length > 0) {
      flattened[0].hasRootGap = threadRoot.hasRootGap;
      flattened[flattened.length - 1].isLatestInThread = true;
    }
    flattenedItems.push(...flattened);
  }

  return flattenedItems;
}




  private getLatestTimestampInTree(node: FeedItem): number {
    if (!node) return 0;
    let latest = node.indexedAt ? new Date(node.indexedAt).getTime() : 0;
    if (node.post?.indexedAt) {
      const postTime = new Date(node.post.indexedAt).getTime();
      if (postTime > latest) latest = postTime;
    }
    if (Array.isArray(node.replies)) {
      for (const reply of node.replies) {
        const replyTime = this.getLatestTimestampInTree(reply);
        if (replyTime > latest) latest = replyTime;
      }
    }
    return latest;
  }

  private flattenThread(thread: FeedItem, depth: number = 0): FeedItem[] {
    const nodes: FeedItem[] = [];
    if (!thread) return nodes;

    if (thread.parent) {
      nodes.push(...this.flattenThread(thread.parent, depth - 1));
    }

    if (thread.post) {
      nodes.push({
        post: thread.post,
        actor: thread.actor,
        reply: thread.reply,
        reason: thread.reason,
        depth: depth,
        continued: false,
        continuedUp: false,
      });
    }

    if (Array.isArray(thread.replies)) {
      for (const reply of thread.replies) {
        if (reply && reply.post) {
          nodes.push(...this.flattenThread(reply, depth + 1));
        }
      }
    }

    if (depth === 0) {
      for (let i = 0; i < nodes.length - 1; i++) {
        const current = nodes[i];
        const next = nodes[i + 1];

        if (next.depth > current.depth) {
          current.continued = true;
          next.continuedUp = true;
        }
      }
    }

    return nodes;
  }
}

export const feedStore = new FeedStore();
