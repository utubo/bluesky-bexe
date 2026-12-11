import { agent, createRichText, nsfwLabel, type PostRef, type ReplyInfo } from '../bsky';
import { convertGifToMp4, type GifToMp4Options } from './gifToMp4';
import { getVideoDimensions } from './mediaAttachment';

const VIDEO_SERVICE_BASE_URL = 'https://video.bsky.app/xrpc';
const JOB_POLL_INTERVAL_MS = 1000;
const UPLOAD_BLOB_LXM = 'com.atproto.repo.uploadBlob';
const GET_JOB_STATUS_LXM = 'app.bsky.video.getJobStatus';

export interface PostVideoBaseOptions {
  text: string;
  alt?: string;
  replyInfo?: ReplyInfo;
  quoteTarget?: PostRef;
  nsfw?: boolean;
}

export interface PostGifVideoOptions extends PostVideoBaseOptions {
  gifFile: Blob;
  conversionOptions?: GifToMp4Options;
}

export interface PostMp4VideoOptions extends PostVideoBaseOptions {
  videoFile: Blob;
  width?: number;
  height?: number;
}

interface ServiceAuthResponse {
  data?: {
    token?: string;
  };
}

interface VideoJobStatus {
  state?: string;
  blob?: unknown;
  error?: string;
}

interface VideoUploadResponse {
  jobId?: string;
  blob?: unknown;
}

interface VideoJobStatusResponse {
  jobStatus?: VideoJobStatus;
}

interface PublishVideoInput extends PostVideoBaseOptions {
  videoBlob: Blob;
  fileName: string;
  width: number;
  height: number;
}

/** Resolve the current user's PDS DID (e.g. "did:web:discina.us-west.host.bsky.network") */
function resolveUserPdsDid(): string {
  const sessionServiceEp = (agent.session as unknown as { serviceEp?: string } | undefined)?.serviceEp;
  const agentAny = agent as unknown as {
    pdsUrl?: URL | string;
    serviceUrl?: URL | string;
  };
  const rawUrl = sessionServiceEp || agentAny.pdsUrl || agentAny.serviceUrl || 'https://bsky.social';
  const hostname = new URL(String(rawUrl)).hostname;
  return `did:web:${hostname}`;
}

/** Acquire a service auth token scoped to the user's PDS */
async function getVideoServiceToken(lxm: string): Promise<string> {
  const aud = resolveUserPdsDid();
  const authRes = (await agent.com.atproto.server.getServiceAuth({
    aud,
    lxm,
  })) as ServiceAuthResponse;

  const token = authRes.data?.token;
  if (!token) {
    throw new Error(`Failed to acquire service auth token for ${lxm}.`);
  }
  return token;
}

/** Poll video processing job until completed or failed */
async function waitForVideoBlob(jobId: string): Promise<unknown> {
  while (true) {
    await new Promise<void>((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));

    const statusToken = await getVideoServiceToken(GET_JOB_STATUS_LXM);
    const statusUrl = new URL(`${VIDEO_SERVICE_BASE_URL}/${GET_JOB_STATUS_LXM}`);
    statusUrl.searchParams.set('jobId', jobId);

    const statusRes = await fetch(statusUrl.toString(), {
      headers: {
        Authorization: `Bearer ${statusToken}`,
      },
    });

    if (!statusRes.ok) {
      throw new Error(`Failed to fetch video job status (${statusRes.status}).`);
    }

    const statusJson = (await statusRes.json()) as VideoJobStatusResponse;
    const jobStatus = statusJson.jobStatus;

    if (jobStatus?.state === 'JOB_STATE_COMPLETED') {
      return jobStatus.blob;
    }

    if (jobStatus?.state === 'JOB_STATE_FAILED') {
      throw new Error(jobStatus.error || 'Server-side video processing failed.');
    }
  }
}

/** Upload an MP4 Blob to the Bluesky video service and return the processed blob reference */
async function uploadVideoBlob(videoBlob: Blob, fileName = 'video.mp4'): Promise<unknown> {
  const did = agent.session?.did;
  if (!did) {
    throw new Error('No active session DID found.');
  }

  const uploadToken = await getVideoServiceToken(UPLOAD_BLOB_LXM);

  const uploadUrl = new URL(`${VIDEO_SERVICE_BASE_URL}/app.bsky.video.uploadVideo`);
  uploadUrl.searchParams.set('did', did);
  uploadUrl.searchParams.set('name', fileName);

  const uploadRes = await fetch(uploadUrl.toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${uploadToken}`,
      'Content-Type': videoBlob.type || 'video/mp4',
    },
    body: videoBlob,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(
      `Video upload failed with status ${uploadRes.status}${errText ? `: ${errText}` : ''}`
    );
  }

  const uploadJson = (await uploadRes.json()) as VideoUploadResponse;
  const blob =
    uploadJson.blob ?? (uploadJson.jobId ? await waitForVideoBlob(uploadJson.jobId) : undefined);

  if (!blob) {
    throw new Error('Video blob reference was not returned after processing.');
  }

  return blob;
}

/** Shared helper that uploads an MP4 blob, waits for processing, and publishes the post */
async function publishVideoPost({
  text,
  videoBlob,
  fileName,
  width,
  height,
  alt = '',
  replyInfo,
  quoteTarget,
  nsfw = false,
}: PublishVideoInput): Promise<PostRef> {
  const uploadedBlob = await uploadVideoBlob(videoBlob, fileName);

  const videoEmbed: Record<string, unknown> = {
    $type: 'app.bsky.embed.video',
    video: uploadedBlob,
    alt,
    aspectRatio: {
      width,
      height,
    },
  };

  const embed: Record<string, unknown> = quoteTarget
    ? {
        $type: 'app.bsky.embed.recordWithMedia',
        media: videoEmbed,
        record: {
          record: {
            uri: quoteTarget.uri,
            cid: quoteTarget.cid,
          },
        },
      }
    : videoEmbed;

  const { text: processedText, facets } = await createRichText(text);

  const postData: Record<string, unknown> = {
    text: processedText,
    facets,
    createdAt: new Date().toISOString(),
    labels: nsfwLabel(nsfw),
    embed,
  };

  if (replyInfo) {
    postData.reply = {
      root: { uri: replyInfo.root.uri, cid: replyInfo.root.cid },
      parent: { uri: replyInfo.parent.uri, cid: replyInfo.parent.cid },
    };
  }

  const res = (await agent.post(postData as Parameters<typeof agent.post>[0])) as unknown as PostRef;
  return { uri: res.uri, cid: res.cid };
}

/**
 * Converts a GIF into an MP4 video, uploads it, and publishes a post with video embed.
 */
export async function postGifVideo({
  text,
  gifFile,
  alt = '',
  replyInfo,
  quoteTarget,
  nsfw = false,
  conversionOptions,
}: PostGifVideoOptions): Promise<PostRef> {
  const converted = await convertGifToMp4(gifFile, conversionOptions);

  return await publishVideoPost({
    text,
    videoBlob: converted.blob,
    fileName: 'gif-animation.mp4',
    width: converted.width,
    height: converted.height,
    alt,
    replyInfo,
    quoteTarget,
    nsfw,
  });
}

/**
 * Uploads an existing MP4 video file directly and publishes a post with video embed.
 */
export async function postMp4Video({
  text,
  videoFile,
  width,
  height,
  alt = '',
  replyInfo,
  quoteTarget,
  nsfw = false,
}: PostMp4VideoOptions): Promise<PostRef> {
  let resolvedWidth = width;
  let resolvedHeight = height;

  if (!resolvedWidth || !resolvedHeight) {
    const dims = await getVideoDimensions(videoFile);
    resolvedWidth = dims.width;
    resolvedHeight = dims.height;
  }

  const fileName =
    videoFile instanceof File && videoFile.name ? videoFile.name : 'video.mp4';

  return await publishVideoPost({
    text,
    videoBlob: videoFile,
    fileName,
    width: resolvedWidth,
    height: resolvedHeight,
    alt,
    replyInfo,
    quoteTarget,
    nsfw,
  });
}
