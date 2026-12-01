import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthError } from '../auth/auth-error.js';
import { readSecretEnv } from '../db/database.config.js';
import { upstreamError, upstreamTimeout } from './openai.client.js';

/** CLOVA General OCR이 받는 이미지 형식. WEBP·HEIC는 받지 않는다. */
export const OCR_FORMATS = { 'image/jpeg': 'jpg', 'image/png': 'png' } as const;
export type OcrLine = { text: string; confidence: number };

/** 업로드를 기다리는 동안 부르므로 짧게 끊는다. */
const OCR_TIMEOUT_MS = 15_000;

/**
 * 네이버 클라우드 CLOVA OCR(General) 호출. 인식한 글자를 줄 단위로 돌려준다.
 * 이미지·인식 결과·키는 로그와 오류에 남기지 않는다.
 */
@Injectable()
export class ClovaOcrClient {
  private readonly logger = new Logger(ClovaOcrClient.name);

  async recognize(data: Buffer, contentType: string): Promise<OcrLine[]> {
    const url = readSecretEnv('CLOVA_OCR_INVOKE_URL')?.trim();
    const secret = readSecretEnv('CLOVA_OCR_SECRET');
    const format = OCR_FORMATS[contentType as keyof typeof OCR_FORMATS];
    if (!url || !secret || !format) {
      this.logger.error(
        !format
          ? 'OCR is not available for this image type'
          : 'CLOVA_OCR_INVOKE_URL or CLOVA_OCR_SECRET is not configured',
      );
      throw upstreamError();
    }
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'X-OCR-SECRET': secret, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(OCR_TIMEOUT_MS),
        body: JSON.stringify({
          version: 'V2',
          requestId: randomUUID(),
          timestamp: Date.now(),
          lang: 'ko',
          images: [{ format, name: 'evidence', data: data.toString('base64') }],
        }),
      });
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      )
        throw upstreamTimeout();
      this.logger.error(`CLOVA OCR request failed: ${(error as Error).name}`);
      throw upstreamError();
    }
    if (!response.ok) {
      // CLOVA 오류 코드(예: 0002 Secret validate failed)만 남기고 본문의 다른 내용은 남기지 않는다.
      const code = await response
        .json()
        .then((body: { code?: unknown }) =>
          typeof body?.code === 'string' &&
          /^[0-9A-Za-z_-]{1,20}$/.test(body.code)
            ? body.code
            : 'unknown',
        )
        .catch(() => 'unknown');
      this.logger.error(
        `CLOVA OCR responded ${response.status} (code ${code})`,
      );
      throw upstreamError();
    }
    try {
      const body = (await response.json()) as {
        images?: {
          inferResult?: string;
          fields?: {
            inferText?: unknown;
            inferConfidence?: unknown;
            lineBreak?: unknown;
          }[];
        }[];
      };
      const image = body.images?.[0];
      if (image?.inferResult !== 'SUCCESS') {
        this.logger.error(
          `CLOVA OCR inference ${image?.inferResult ?? 'missing'}`,
        );
        throw upstreamError();
      }
      return toLines(image.fields ?? []);
    } catch (error) {
      if (error instanceof AuthError) throw error;
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw upstreamTimeout();
      this.logger.error('CLOVA OCR response was not valid JSON');
      throw upstreamError();
    }
  }
}

/** 단어 조각을 lineBreak 기준으로 줄로 묶고, 줄 신뢰도는 가장 낮은 조각 값으로 둔다. */
export function toLines(
  fields: {
    inferText?: unknown;
    inferConfidence?: unknown;
    lineBreak?: unknown;
  }[],
): OcrLine[] {
  const lines: OcrLine[] = [];
  let words: string[] = [];
  let confidence = 1;
  const flush = () => {
    const text = words.join(' ').trim();
    if (text) lines.push({ text, confidence });
    words = [];
    confidence = 1;
  };
  for (const field of fields) {
    if (typeof field.inferText === 'string') words.push(field.inferText);
    if (typeof field.inferConfidence === 'number')
      confidence = Math.min(confidence, field.inferConfidence);
    if (field.lineBreak === true) flush();
  }
  flush();
  return lines;
}
