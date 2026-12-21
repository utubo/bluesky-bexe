export const MAX_IMAGES = 10;

export interface AttachedImage {
  file: File;
  previewUrl: string;
}

/**
 * Append valid image files up to MAX_IMAGES and generate object URLs for preview.
 */
export function appendAttachedImages(
  current: AttachedImage[],
  files: Iterable<File>,
  maxImages: number = MAX_IMAGES
): AttachedImage[] {
  const next = [...current];
  for (const file of files) {
    if (next.length >= maxImages) break;
    if (!file.type.startsWith('image/')) continue;
    next.push({
      file,
      previewUrl: URL.createObjectURL(file),
    });
  }
  return next;
}

/**
 * Remove a single image at the given index and revoke its object URL.
 */
export function removeAttachedImageAt(
  current: AttachedImage[],
  index: number
): AttachedImage[] {
  if (index < 0 || index >= current.length) return current;
  const target = current[index];
  if (target?.previewUrl) {
    URL.revokeObjectURL(target.previewUrl);
  }
  return current.filter((_, i) => i !== index);
}

/**
 * Revoke all preview object URLs and return an empty array.
 */
export function clearAttachedImages(current: AttachedImage[]): AttachedImage[] {
  for (const img of current) {
    if (img.previewUrl) {
      URL.revokeObjectURL(img.previewUrl);
    }
  }
  return [];
}

/**
 * Extract image files from a clipboard event, if any.
 */
export function extractImagesFromClipboard(e: ClipboardEvent): File[] {
  const items = e.clipboardData?.items;
  if (!items) return [];

  const files: File[] = [];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

/**
 * Extract image files from a drag-and-drop event, if any.
 */
export function extractImagesFromDrop(e: DragEvent): File[] {
  const files = e.dataTransfer?.files;
  if (!files) return [];

  const imageFiles: File[] = [];
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      imageFiles.push(file);
    }
  }
  return imageFiles;
}
