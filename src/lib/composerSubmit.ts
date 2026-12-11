import { getContext, setContext } from 'svelte';
import { safely } from '$lib/errorStore.svelte';
import { msg } from '$lib/i18n.svelte';
import {
  postText,
  postReply,
  postQuote,
  postWithImages,
  type PostRef,
  type ReplyInfo,
} from '$lib/bsky';
import { feedStore } from '$lib/feedStore.svelte';
import { clearAttachedImages, type AttachedImage } from '$lib/media/imageAttachment';
import { postGifVideo } from '$lib/media/postGifVideo';
import { settingsStore } from '$lib/settingsStore.svelte';
import { loadingOverlay } from '$lib/loadingOverlay.svelte';

export const COMPOSE_CONTEXT_KEY = 'compose_context';

export interface ComposeContextOptions {
  onPostSuccess?: (result?: any) => Promise<void> | void;
}

/** Check whether a File represents a GIF animation */
function isGifFile(file: File): boolean {
  return file.type === 'image/gif' || file.name.toLowerCase().endsWith('.gif');
}

/**
 * Register composer context options in a parent component.
 */
export function setComposeContext(options: ComposeContextOptions): ComposeContextOptions {
  return setContext<ComposeContextOptions>(COMPOSE_CONTEXT_KEY, options);
}

/**
 * Read composer context options during component initialization.
 */
export function getComposeContext(): ComposeContextOptions | undefined {
  return getContext<ComposeContextOptions>(COMPOSE_CONTEXT_KEY);
}

export type TargetReplyType = 'reply' | 'user_reply' | 'quote';

export interface ComposeTarget {
  type: TargetReplyType;
  item: FeedItem;
}

export interface SubmitComposeParams {
  content: string;
  tags?: string[];
  composeTarget?: ComposeTarget | null;
  targetAuthor?: any;
  attachedImages?: AttachedImage[];
  nsfw?: boolean;
}

export interface ExecuteComposePostOptions extends SubmitComposeParams {
  isEmpty: boolean;
  canSubmit?: boolean;
  onSetPosting: (posting: boolean) => void;
  onResetState: (clearedImages: AttachedImage[]) => void | Promise<void>;
  errorToast?: string;
}

export function buildFullContent(content: string, tags: string[] = []): string {
  if (!tags || tags.length === 0) return content;
  return content ? `${content} ${tags.join(' ')}` : tags.join(' ');
}

/**
 * Check if the keyboard event is a valid Enter key submission.
 * Stops event propagation and ignores IME composition.
 */
export function isEnterSubmitKey(e: KeyboardEvent): boolean {
  if (e.nativeEvent?.isComposing) {
    e.stopPropagation();
    return false;
  }
  if (e.key !== 'Enter') {
    return false;
  }
  e.stopPropagation();
  if (e.ctrlKey || e.metaKey || settingsStore.enterToSend && !e.shiftKey) {
    e.preventDefault();
    return true;
  }
  return false;
}

export async function submitComposeContent({
  content,
  tags = [],
  composeTarget = null,
  targetAuthor,
  attachedImages = [],
  nsfw = false,
}: SubmitComposeParams): Promise<PostRef> {
  let finalContent = content;
  let replyInfo: ReplyInfo | undefined = undefined;
  let quoteTarget: PostRef | undefined = undefined;

  if (composeTarget) {
    const post = composeTarget.item.post;
    if (composeTarget.type === 'reply') {
      const parent = { uri: post.uri, cid: post.cid };
      const existingRecord = post.record as any;
      const root = existingRecord?.reply?.root || { uri: post.uri, cid: post.cid };
      replyInfo = { parent, root };
    } else if (composeTarget.type === 'user_reply') {
      const handle = targetAuthor?.handle;
      if (handle && !content.startsWith(`@${handle}`)) {
        finalContent = `@${handle} ${finalContent}`;
      }
    } else if (composeTarget.type === 'quote') {
      quoteTarget = { uri: post.uri, cid: post.cid };
    }
    feedStore.invalidateCache('mentions');
  }

  finalContent = buildFullContent(finalContent, tags);

  if (attachedImages.length > 0) {
    const firstFile = attachedImages[0].file;

    // Route GIF files to video conversion and upload instead of static image embed
    if (isGifFile(firstFile)) {
      return await loadingOverlay.wrap(() =>
        postGifVideo({
          text: finalContent,
          gifFile: firstFile,
          alt: '',
          replyInfo,
          quoteTarget,
          nsfw,
        })
      );
    }

    const imagePayloads = attachedImages.map((img) => ({
      blob: img.file,
      alt: '',
    }));
    return await postWithImages(finalContent, imagePayloads, replyInfo, quoteTarget, nsfw);
  }
  if (replyInfo) {
    return await postReply(finalContent, replyInfo.parent, replyInfo.root, nsfw);
  }
  if (quoteTarget) {
    return await postQuote(finalContent, quoteTarget, nsfw);
  }
  return await postText(finalContent, nsfw);
}

/**
 * Create a bound post executor that captures compose context during component setup.
 */
export function createComposeExecutor() {
  const composeCtx = getComposeContext();

  return async function executeComposePost({
    content,
    tags = [],
    composeTarget = null,
    targetAuthor,
    attachedImages = [],
    nsfw = false,
    isEmpty,
    canSubmit = true,
    onSetPosting,
    onResetState,
    errorToast = msg.toastPostFailed,
  }: ExecuteComposePostOptions): Promise<void> {
    if (isEmpty || !canSubmit) return;

    onSetPosting(true);
    await safely(async () => {
      const result = await submitComposeContent({
        content,
        tags,
        composeTarget,
        targetAuthor,
        attachedImages,
        nsfw,
      });

      const cleared = clearAttachedImages(attachedImages);
      onResetState(cleared);
      await composeCtx?.onPostSuccess?.(result);
    }, errorToast);
    onSetPosting(false);
  };
}

