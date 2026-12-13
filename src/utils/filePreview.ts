import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { Response } from 'express';
import { logger } from '../config/logger.js';
import { AppError } from '../errors/AppError.js';
import { resolveAssetUrl } from './asset.js';

export interface StreamableFile {
  storageKey: string;
  mimeType: string;
}

/**
 * Streams a stored file to the visitor, to read on the page or, with
 * `downloadName`, to save under that name. The bytes pass through without being
 * held in memory (papers can be 50 MB).
 */
export const streamFile = async (file: StreamableFile, res: Response, downloadName?: string): Promise<void> => {
  const controller = new AbortController();
  const onClose = () => controller.abort();
  res.once('close', onClose);

  try {
    const upstream = await fetch(resolveAssetUrl(file.storageKey), { signal: controller.signal });
    if (!upstream.ok || !upstream.body) {
      logger.warn({ status: upstream.status, storageKey: file.storageKey }, 'File stream: could not read the stored file');
      throw new AppError('This file is not available right now', 502, 'INTERNAL');
    }

    // attachment() encodes non-English names and guards against header injection.
    if (downloadName) res.attachment(downloadName);
    else res.set('Content-Disposition', 'inline');
    res.set({
      'Content-Type': file.mimeType,
      'Cache-Control': downloadName ? 'no-store' : 'public, max-age=600',
      'X-Robots-Tag': 'noindex',
    });
    const length = upstream.headers.get('content-length');
    // fetch() decompresses, so the upstream length only holds for unencoded bodies.
    if (length && !upstream.headers.get('content-encoding')) res.set('Content-Length', length);

    await pipeline(Readable.fromWeb(upstream.body as WebReadableStream), res);
  } catch (error) {
    if (controller.signal.aborted) return; // the visitor left the page
    if (res.headersSent) {
      logger.warn({ err: error, storageKey: file.storageKey }, 'File stream: stream interrupted');
      res.destroy();
      return;
    }
    // Nothing sent yet: the error goes out as JSON, without the file's headers.
    ['Content-Type', 'Content-Length', 'Content-Disposition', 'Cache-Control'].forEach((h) => res.removeHeader(h));
    if (error instanceof AppError) throw error;
    logger.warn({ err: error, storageKey: file.storageKey }, 'File stream: could not reach the stored file');
    throw new AppError('This file is not available right now', 502, 'INTERNAL');
  } finally {
    res.off('close', onClose);
  }
};
