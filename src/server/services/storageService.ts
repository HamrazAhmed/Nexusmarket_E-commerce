import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export interface SaveImageInput {
  buffer: Buffer;
  extension: 'jpg' | 'png' | 'webp' | 'gif';
  sellerId: string;
}

export interface StoredImageResult {
  url: string;
  key: string;
}

export interface ImageStorageProvider {
  saveProductImage(input: SaveImageInput): Promise<StoredImageResult>;
  deleteProductImage(key: string): Promise<void>;
}

/**
 * Local Disk Storage Provider (default for dev / single-node deployments).
 * Swap with an S3 / Cloudinary / R2 implementation of ImageStorageProvider when scaling horizontally.
 */
class LocalDiskImageStorage implements ImageStorageProvider {
  private readonly baseDir: string;

  constructor() {
    this.baseDir = path.resolve(process.cwd(), 'public', 'uploads', 'products');
  }

  async saveProductImage(input: SaveImageInput): Promise<StoredImageResult> {
    const safeSellerId = input.sellerId.replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `${crypto.randomUUID()}.${input.extension}`;
    const relativeKey = `${safeSellerId}/${fileName}`;
    const targetDir = path.join(this.baseDir, safeSellerId);
    const targetPath = path.join(targetDir, fileName);

    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(targetPath, input.buffer);

    return {
      url: `/uploads/products/${relativeKey}`,
      key: relativeKey,
    };
  }

  async deleteProductImage(key: string): Promise<void> {
    const normalized = key.replace(/^\/+/, '');
    const targetPath = path.resolve(this.baseDir, normalized);
    if (!targetPath.startsWith(this.baseDir)) return;
    await fs.unlink(targetPath).catch(() => undefined);
  }
}

const defaultStorageProvider: ImageStorageProvider = new LocalDiskImageStorage();

export function getImageStorageProvider(): ImageStorageProvider {
  return defaultStorageProvider;
}

/**
 * Validates image file type by inspecting magic bytes (not file extension or Content-Type).
 */
export function detectImageExtensionFromMagicBytes(
  buf: Buffer
): 'jpg' | 'png' | 'webp' | 'gif' | null {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // GIF: GIF8
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return 'gif';
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }

  return null;
}
