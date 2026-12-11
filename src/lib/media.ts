import crypto from 'crypto';
import { db } from '../db/index.ts';
import { mediaAssets } from '../db/schema.ts';

export const DEFAULT_CAKE_IMAGE = '/src/assets/images/cake_belgian_truffle_1796886471306.jpg';
const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

type DbExecutor = Pick<typeof db, 'insert'>;

export function parseValidatedImageDataUrl(
  input: string | undefined,
  maxBytes = 1_500_000,
): { mimeType: string; base64Data: string; byteLength: number } | null {
  if (!input) return null;
  const trimmed = input.trim();
  const match = trimmed.match(DATA_URL_RE);
  if (!match) return null;

  const mimeType = match[1];
  const base64Data = match[2];
  const byteLength = Buffer.from(base64Data, 'base64').byteLength;
  if (byteLength > maxBytes) {
    throw new Error('Uploaded image is too large. Please choose a smaller photo.');
  }
  return { mimeType, base64Data, byteLength };
}

export async function persistImageAsset(
  input: string | undefined,
  options: { fallback?: string; maxBytes?: number; executor?: DbExecutor } = {},
): Promise<string | undefined> {
  const maxBytes = options.maxBytes ?? 1_500_000;
  if (!input) return options.fallback;
  const trimmed = input.trim();

  if (
    trimmed.startsWith('/src/assets/images/') ||
    trimmed.startsWith('/api/media/') ||
    trimmed.startsWith('https://')
  ) {
    return trimmed;
  }

  const parsed = parseValidatedImageDataUrl(trimmed, maxBytes);
  if (!parsed) {
    return options.fallback;
  }

  const id = `m_${crypto.randomBytes(10).toString('hex')}`;
  const executor = options.executor ?? db;
  await executor.insert(mediaAssets).values({
    id,
    mimeType: parsed.mimeType,
    dataBase64: parsed.base64Data,
    sizeBytes: parsed.byteLength,
  });

  return `/api/media/${id}`;
}
