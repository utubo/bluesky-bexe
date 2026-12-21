export interface AttachedVideo {
  file: File;
  previewUrl: string;
  width: number;
  height: number;
}

export interface VideoDimensions {
  width: number;
  height: number;
}

export type ClassifiedMediaFiles =
  | { kind: 'video'; videoFile: File }
  | { kind: 'images'; imageFiles: File[] }
  | { kind: 'none' };

export function isGifFile(file: Blob & { name?: string }): boolean {
  if (file.type === 'image/gif') return true;
  return typeof file.name === 'string' && file.name.toLowerCase().endsWith('.gif');
}

export function isMp4File(file: Blob & { name?: string }): boolean {
  if (file.type === 'video/mp4') return true;
  return typeof file.name === 'string' && file.name.toLowerCase().endsWith('.mp4');
}

export function isImageFile(file: Blob & { name?: string }): boolean {
  if (isMp4File(file)) return false;
  if (file.type.startsWith('image/')) return true;
  if (typeof file.name !== 'string') return false;
  return /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name);
}

/**
 * Extract video dimensions via an offscreen <video> element.
 */
export function getVideoDimensions(file: Blob): Promise<VideoDimensions> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.src = '';
      URL.revokeObjectURL(url);
    };

    video.onloadedmetadata = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      cleanup();

      if (width > 0 && height > 0) {
        resolve({ width, height });
      } else {
        reject(new Error('Could not read valid video dimensions.'));
      }
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Failed to load video metadata.'));
    };

    video.src = url;
  });
}

export async function createAttachedVideo(file: File): Promise<AttachedVideo> {
  const { width, height } = await getVideoDimensions(file);
  return {
    file,
    previewUrl: URL.createObjectURL(file),
    width,
    height,
  };
}

export function clearAttachedVideo(video: AttachedVideo | null): null {
  if (video?.previewUrl) {
    URL.revokeObjectURL(video.previewUrl);
  }
  return null;
}

/**
 * Classify files into MP4 (single video takes priority) or images.
 */
export function classifyMediaFiles(
  files: Iterable<File> | FileList | null | undefined
): ClassifiedMediaFiles {
  if (!files) return { kind: 'none' };

  const list = Array.from(files);
  if (list.length === 0) return { kind: 'none' };

  const mp4File = list.find(isMp4File);
  if (mp4File) {
    return { kind: 'video', videoFile: mp4File };
  }

  const imageFiles = list.filter(isImageFile);
  if (imageFiles.length > 0) {
    return { kind: 'images', imageFiles };
  }

  return { kind: 'none' };
}

export function classifyDropMediaFiles(e: DragEvent): ClassifiedMediaFiles {
  const dt = e.dataTransfer;
  if (!dt) return { kind: 'none' };

  if (dt.files && dt.files.length > 0) {
    return classifyMediaFiles(dt.files);
  }

  if (dt.items && dt.items.length > 0) {
    const files: File[] = [];
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    return classifyMediaFiles(files);
  }

  return { kind: 'none' };
}

export function classifyClipboardMediaFiles(e: ClipboardEvent): ClassifiedMediaFiles {
  const items = e.clipboardData?.items;
  if (!items || items.length === 0) return { kind: 'none' };

  const files: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind === 'file') {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return classifyMediaFiles(files);
}
