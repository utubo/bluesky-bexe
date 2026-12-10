import { GifReader } from 'omggif';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export interface ConvertedMp4 {
  blob: Blob;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
}

export interface GifToMp4Options {
  /** Target output frame rate (default: 15) */
  fps?: number;
  /** Target bitrate in bps (default: 1_500_000) */
  bitrate?: number;
  /** Maximum output width; scales down while preserving aspect ratio if exceeded */
  maxWidth?: number;
}

/** Round dimensions down to even numbers for H.264 compatibility */
function toEvenSize(value: number): number {
  const even = Math.floor(value / 2) * 2;
  return Math.max(2, even);
}

/** Probe candidate H.264 codec configurations via WebCodecs */
async function resolveSupportedH264Codec(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<string> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs (VideoEncoder) is not available in this environment.');
  }

  const candidates = [
    'avc1.42E01E', // Baseline Profile Level 3.0
    'avc1.42001F', // Baseline Profile Level 3.1
    'avc1.4D001F', // Main Profile Level 3.1
  ];

  for (const codec of candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: 'avc' },
      });
      if (support.supported) {
        return codec;
      }
    } catch {
      // Try next candidate codec
    }
  }

  throw new Error('No supported H.264 encoder configuration found.');
}

/**
 * Converts a GIF File or Blob into an MP4 video Blob.
 */
export async function convertGifToMp4(
  gifFile: Blob,
  options: GifToMp4Options = {}
): Promise<ConvertedMp4> {
  const fps = options.fps ?? 15;
  const bitrate = options.bitrate ?? 1_500_000;

  const arrayBuffer = await gifFile.arrayBuffer();
  const reader = new GifReader(new Uint8Array(arrayBuffer));

  const rawWidth = reader.width;
  const rawHeight = reader.height;
  const frameCount = reader.numFrames();

  if (rawWidth <= 0 || rawHeight <= 0 || frameCount <= 0) {
    throw new Error('Failed to read valid GIF frames.');
  }

  // Compute output dimensions (aligned to even numbers for H.264)
  let targetWidth = rawWidth;
  let targetHeight = rawHeight;
  if (options.maxWidth && rawWidth > options.maxWidth) {
    targetWidth = options.maxWidth;
    targetHeight = Math.round((rawHeight * options.maxWidth) / rawWidth);
  }
  const outWidth = toEvenSize(targetWidth);
  const outHeight = toEvenSize(targetHeight);

  const codec = await resolveSupportedH264Codec(outWidth, outHeight, fps, bitrate);

  // Working canvas for compositing GIF frames at original resolution
  const gifCanvas = document.createElement('canvas');
  gifCanvas.width = rawWidth;
  gifCanvas.height = rawHeight;
  const gifCtx = gifCanvas.getContext('2d', { willReadFrequently: true });
  if (!gifCtx) {
    throw new Error('Failed to acquire 2D context for GIF compositing canvas.');
  }

  // Output canvas for resizing and encoding into MP4
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outWidth;
  outCanvas.height = outHeight;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) {
    throw new Error('Failed to acquire 2D context for output canvas.');
  }

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width: outWidth,
      height: outHeight,
    },
    fastStart: 'in-memory',
  });

  let encoderError: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err;
    },
  });

  encoder.configure({
    codec,
    width: outWidth,
    height: outHeight,
    bitrate,
    framerate: fps,
    avc: { format: 'avc' },
  });

  const rgbaPixels = new Uint8ClampedArray(rawWidth * rawHeight * 4);
  let elapsedMs = 0;

  try {
    for (let i = 0; i < frameCount; i++) {
      if (encoderError) throw encoderError;

      const frameInfo = reader.frameInfo(i);
      // GIF delay is in 1/100s units; treat 0 or tiny values as 100ms
      const delayCs = frameInfo.delay > 0 ? frameInfo.delay : 10;
      const frameDurationMs = Math.max(20, delayCs * 10);

      // Save canvas state before disposal mode 3 (restore to previous)
      const previousSnapshot =
        frameInfo.disposal === 3
          ? gifCtx.getImageData(0, 0, rawWidth, rawHeight)
          : null;

      // Decode frame RGBA pixels and blit the sub-rectangle onto the working canvas
      reader.decodeAndBlitFrameRGBA(i, rgbaPixels);
      const patchCanvas = document.createElement('canvas');
      patchCanvas.width = frameInfo.width;
      patchCanvas.height = frameInfo.height;
      const patchCtx = patchCanvas.getContext('2d');
      if (!patchCtx) {
        throw new Error('Failed to initialize frame patch canvas.');
      }

      const patchImageData = patchCtx.createImageData(frameInfo.width, frameInfo.height);
      for (let y = 0; y < frameInfo.height; y++) {
        for (let x = 0; x < frameInfo.width; x++) {
          const srcX = frameInfo.x + x;
          const srcY = frameInfo.y + y;
          const srcIdx = (srcY * rawWidth + srcX) * 4;
          const dstIdx = (y * frameInfo.width + x) * 4;
          patchImageData.data[dstIdx] = rgbaPixels[srcIdx];
          patchImageData.data[dstIdx + 1] = rgbaPixels[srcIdx + 1];
          patchImageData.data[dstIdx + 2] = rgbaPixels[srcIdx + 2];
          patchImageData.data[dstIdx + 3] = rgbaPixels[srcIdx + 3];
        }
      }
      patchCtx.putImageData(patchImageData, 0, 0);
      gifCtx.drawImage(patchCanvas, frameInfo.x, frameInfo.y);

      // Fill with white background before drawing to output canvas (avoids black fill on transparent GIFs)
      outCtx.fillStyle = '#ffffff';
      outCtx.fillRect(0, 0, outWidth, outHeight);
      outCtx.drawImage(gifCanvas, 0, 0, outWidth, outHeight);

      const timestampUs = Math.round(elapsedMs * 1000);
      const durationUs = Math.round(frameDurationMs * 1000);

      const videoFrame = new VideoFrame(outCanvas, {
        timestamp: timestampUs,
        duration: durationUs,
      });

      encoder.encode(videoFrame, { keyFrame: i === 0 || i % 30 === 0 });
      videoFrame.close();

      elapsedMs += frameDurationMs;

      // Apply disposal behavior for subsequent frames
      if (frameInfo.disposal === 2) {
        gifCtx.clearRect(frameInfo.x, frameInfo.y, frameInfo.width, frameInfo.height);
      } else if (frameInfo.disposal === 3 && previousSnapshot) {
        gifCtx.putImageData(previousSnapshot, 0, 0);
      }

      // Wait if encoder queue grows too large
      if (encoder.encodeQueueSize > 10) {
        await new Promise<void>((resolve) => {
          encoder.addEventListener('dequeue', () => resolve(), { once: true });
        });
      }
    }

    await encoder.flush();
    if (encoderError) throw encoderError;
  } finally {
    encoder.close();
  }

  muxer.finalize();
  const mp4Buffer = muxer.target.buffer;

  return {
    blob: new Blob([mp4Buffer], { type: 'video/mp4' }),
    width: outWidth,
    height: outHeight,
    frameCount,
    durationMs: elapsedMs,
  };
}
