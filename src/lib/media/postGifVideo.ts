// postGifVideo.ts (MIT License)

import { agent, createRichText, nsfwLabel, type PostRef, type ReplyInfo } from '../bsky';
import { convertGifToMp4, type GifToMp4Options } from './gifToMp4';

const VIDEO_SERVICE_BASE_URL = 'https://video.bsky.app/xrpc';
const JOB_POLL_INTERVAL_MS = 1000;
const UPLOAD_BLOB_LXM = 'com.atproto.repo.uploadBlob';
const GET_JOB_STATUS_LXM = 'app.bsky.video.getJobStatus';

export interface PostGifVideoOptions {
  text: string;
  gifFile: Blob;
  alt?: string;
  replyInfo?: ReplyInfo;
  quoteTarget?: PostRef;
  nsfw?: boolean;
  conversionOptions?: GifToMp4Options;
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
async function uploadVideoBlob(videoBlob: Blob, fileName = 'animation.mp4'): Promise<unknown> {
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
  const blob = uploadJson.blob ?? (uploadJson.jobId ? await waitForVideoBlob(uploadJson.jobId) : undefined);

  if (!blob) {
    throw new Error('Video blob reference was not returned after processing.');
  }

  return blob;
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
  const videoBlob = await uploadVideoBlob(converted.blob, 'gif-animation.mp4');

  const videoEmbed: Record<string, unknown> = {
    $type: 'app.bsky.embed.video',
    video: videoBlob,
    alt,
    aspectRatio: {
      width: converted.width,
      height: converted.height,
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
