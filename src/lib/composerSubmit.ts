import { getContext, setContext, tick } from 'svelte';
import { safely } from '$lib/errorStore.svelte';
import { msg } from '$lib/i18n.svelte';
import {
  postText,
  postReply,
  postQuote,
  postWithImages,
  editPost,
  type FeedItem,
  type PostRef,
  type ReplyInfo,
} from '$lib/bsky';
import { feedStore } from '$lib/feedStore.svelte';
import { settingsStore } from '$lib/settingsStore.svelte';
import { loadingOverlay } from '$lib/loadingOverlay.svelte';
import { clearAttachedImages, type AttachedImage } from '$lib/media/imageAttachment';
import {
  clearAttachedVideo,
  isGifFile,
  isMp4File,
  type AttachedVideo,
} from '$lib/media/mediaAttachment';
import { postGifVideo, postMp4Video } from '$lib/media/postGifVideo';
import { openConfirmDialog } from '$lib/customDialogStore.svelte';

export const COMPOSE_CONTEXT_KEY = 'compose_context';

export interface ComposeContextOptions {
  onPostSuccess?: (result?: any) => Promise<void> | void;
}

export function setComposeContext(options: ComposeContextOptions): ComposeContextOptions {
  return setContext<ComposeContextOptions>(COMPOSE_CONTEXT_KEY, options);
}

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
  attachedVideo?: AttachedVideo | null;
  nsfw?: boolean;
}

export interface ClearedAttachments {
  images: AttachedImage[];
  video: null;
}

export interface ExecuteComposePostOptions extends SubmitComposeParams {
  isEmpty: boolean;
  canSubmit?: boolean;
  onSetPosting: (posting: boolean) => void;
  onResetState: (cleared: ClearedAttachments) => void | Promise<void>;
  onAfterTick?: () => void | Promise<void>;
  errorToast?: string;
}

export function buildFullContent(content: string, tags: string[] = []): string {
  if (!tags || tags.length === 0) return content;
  return content ? `${content} ${tags.join(' ')}` : tags.join(' ');
}

export function isEnterSubmitKey(e: KeyboardEvent): boolean {
  if (e.nativeEvent?.isComposing) {
    e.stopPropagation();
    return false;
  }
  if (e.key !== 'Enter') {
    return false;
  }
  e.stopPropagation();
  if (e.ctrlKey || e.metaKey || (settingsStore.enterToSend && !e.shiftKey)) {
    e.preventDefault();
    return true;
  }
  return false;
}

async function submitComposeContent({
  content,
  tags = [],
  composeTarget = null,
  targetAuthor,
  attachedImages = [],
  attachedVideo = null,
  nsfw = false,
}: SubmitComposeParams): Promise<PostRef|undefined> {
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

  const masked = maskEnclosedText(finalContent);
  let shouldMaskAfterPost = false;
  if (finalContent !== masked) {
    const cnf = (await openConfirmDialog(masked, {
      title: msg.dlgMaskConfirmTitle,
      buttons: [
        { label: msg.dlgMaskConfirmRaw, id: 'raw' },
        { label: msg.dlgMaskConfirmOk, id: 'masked', type: 'submit', focused: true },
      ],
    }));
    if (!cnf) {
      return;
    }
    if (cnf === 'masked') {
      shouldMaskAfterPost = true;
      finalContent = stripEnclosedTags(finalContent);
    }
  }

  finalContent = buildFullContent(finalContent, tags);

  const res = await (async () => {
    // 1. Direct MP4 attachment (from drag-and-drop / file selection)
    if (attachedVideo) {
      return await loadingOverlay.wrap(() =>
        postMp4Video({
          text: finalContent,
          videoFile: attachedVideo.file,
          width: attachedVideo.width,
          height: attachedVideo.height,
          alt: '',
          replyInfo,
          quoteTarget,
          nsfw,
        })
      );
    }

    // 2. Image or GIF attachments
    if (attachedImages.length > 0) {
      const firstFile = attachedImages[0].file;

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

      if (isMp4File(firstFile)) {
        return await loadingOverlay.wrap(() =>
          postMp4Video({
            text: finalContent,
            videoFile: firstFile,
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
  })();
  if (shouldMaskAfterPost) {
    try {
      await editPost(res.uri, masked);
    } catch (err) {
      throw 'Failed to apply spoiler mask via editPost:';
    }
  }
  return res;
}

export function createComposeExecutor() {
  const composeCtx = getComposeContext();

  return async function executeComposePost({
    content,
    tags = [],
    composeTarget = null,
    targetAuthor,
    attachedImages = [],
    attachedVideo = null,
    nsfw = false,
    isEmpty,
    canSubmit = true,
    onSetPosting,
    onResetState,
    onAfterTick,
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
        attachedVideo,
        nsfw,
      });
      if (!result) {
        // Canceled.
        return;
      }

      const clearedImages = clearAttachedImages(attachedImages);
      const clearedVideo = clearAttachedVideo(attachedVideo);
      await onResetState({
        images: clearedImages,
        video: clearedVideo,
      });

      await tick();
      await onAfterTick?.();
      await composeCtx?.onPostSuccess?.(result);
    }, errorToast);
    onSetPosting(false);
  };
}

/**
 * Replaces text enclosed between startTag and endTag with repeated maskChar characters.
 * Unclosed start tags are left as-is.
 */
export function maskEnclosedText(text: string): string {
  const startTag = settingsStore.maskStart;
  const endTag = settingsStore.maskEnd;
  const maskChar = settingsStore.maskChar;

  if (!text || !startTag || !endTag || !maskChar) {
    return text;
  }

  let result = '';
  let cursor = 0;

  while (cursor < text.length) {
    const startIndex = text.indexOf(startTag, cursor);
    if (startIndex === -1) {
      result += text.slice(cursor);
      break;
    }

    const contentStart = startIndex + startTag.length;
    const endIndex = text.indexOf(endTag, contentStart);

    // Leave unclosed tags untouched so incomplete typing does not swallow the rest of the post.
    if (endIndex === -1) {
      result += text.slice(cursor);
      break;
    }

    result += text.slice(cursor, startIndex);

    const target = text.slice(contentStart, endIndex);
    const charCount = Array.from(target).length;
    result += maskChar.repeat(charCount);

    cursor = endIndex + endTag.length;
  }

  return result;
}

export interface StripEnclosedTagsOptions {
  startTag?: string;
  endTag?: string;
}

/**
 * Removes startTag and endTag delimiters around enclosed text while keeping the inner text.
 * Unclosed start tags are left as-is.
 */
export function stripEnclosedTags(
  text: string,
  options: StripEnclosedTagsOptions = {}
): string {
  const startTag = options.startTag ?? settingsStore.maskStart;
  const endTag = options.endTag ?? settingsStore.maskEnd;

  if (!text || !startTag || !endTag) {
    return text;
  }

  let result = '';
  let cursor = 0;

  while (cursor < text.length) {
    const startIndex = text.indexOf(startTag, cursor);
    if (startIndex === -1) {
      result += text.slice(cursor);
      break;
    }

    const contentStart = startIndex + startTag.length;
    const endIndex = text.indexOf(endTag, contentStart);

    // Leave unclosed start tags untouched so incomplete delimiters are not eaten accidentally.
    if (endIndex === -1) {
      result += text.slice(cursor);
      break;
    }

    result += text.slice(cursor, startIndex);
    result += text.slice(contentStart, endIndex);

    cursor = endIndex + endTag.length;
  }

  return result;
}
