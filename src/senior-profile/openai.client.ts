import { Injectable, Logger } from '@nestjs/common';
import { AuthError } from '../auth/auth-error.js';
import { readSecretEnv } from '../db/database.config.js';
import { AUDIO_EXTENSIONS } from './audio.js';

/** LLM 호출 실패. 다시 시도할 수 있으므로 details.retryable을 붙인다 (명세 1.1). */
export const upstreamError = () =>
  new AuthError(
    502,
    'UPSTREAM_ERROR',
    'AI 응답을 받지 못했습니다. 다시 시도해 주세요.',
    { retryable: true },
  );
export const upstreamTimeout = () =>
  new AuthError(
    504,
    'UPSTREAM_TIMEOUT',
    'AI 응답이 늦어지고 있습니다. 다시 시도해 주세요.',
    { retryable: true },
  );

export type JsonRequest = {
  /** 구조화 출력 스키마 이름 (영문·숫자·_·-) */
  name: string;
  system: string;
  user: string;
  /** strict 모드 JSON Schema. 모든 속성을 required에 넣고 additionalProperties: false */
  schema: Record<string, unknown>;
  timeoutMs: number;
};

const DEFAULT_MODEL = 'gpt-5-mini';
/**
 * 기본 모델의 추론 강도. 2026-12-01 실측에서 기본값(medium)은 추출이 20초를 넘겼고,
 * minimal은 같은 경력을 둘로 나누고 이미 말한 기간을 다시 물었다. low는 추출 11~14초.
 */
const DEFAULT_REASONING_EFFORT = 'low';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_STT_MODEL = 'gpt-4o-mini-transcribe';

/**
 * OpenAI Chat Completions의 구조화 출력(json_schema)으로 JSON 하나를 받고,
 * Audio Transcriptions로 말하기 답변 녹음을 텍스트로 바꾼다.
 * 응답 내용·키·원문·녹음은 로그와 오류에 남기지 않는다. 어르신 답변 원문이 들어가기 때문이다.
 */
@Injectable()
export class OpenAiClient {
  private readonly logger = new Logger(OpenAiClient.name);

  async json(request: JsonRequest): Promise<unknown> {
    // 모델을 바꾸면 추론 옵션을 받지 않는 모델일 수 있어 지정했을 때만 보낸다.
    const effort =
      process.env.OPENAI_REASONING_EFFORT ||
      (process.env.OPENAI_MODEL ? undefined : DEFAULT_REASONING_EFFORT);
    const response = await this.post(
      '/chat/completions',
      {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || DEFAULT_MODEL,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: request.name,
              strict: true,
              schema: request.schema,
            },
          },
          // 추론 모델에서만 쓰는 옵션이라 설정했을 때만 보낸다.
          ...(effort ? { reasoning_effort: effort } : {}),
        }),
      },
      request.timeoutMs,
    );
    try {
      const body = (await response.json()) as {
        choices?: {
          finish_reason?: string;
          message?: { content?: string | null; refusal?: string | null };
        }[];
      };
      const choice = body.choices?.[0];
      // 길이 초과로 잘렸거나 거절한 응답은 JSON이 온전하지 않다.
      if (
        choice?.finish_reason !== 'stop' ||
        choice.message?.refusal ||
        typeof choice.message?.content !== 'string'
      ) {
        this.logger.error(
          `OpenAI returned no usable content (${choice?.finish_reason ?? 'none'})`,
        );
        throw upstreamError();
      }
      return JSON.parse(choice.message.content) as unknown;
    } catch (error) {
      if (error instanceof AuthError) throw error;
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw upstreamTimeout();
      this.logger.error('OpenAI response was not valid JSON');
      throw upstreamError();
    }
  }

  /**
   * 녹음 하나를 한국어 텍스트로 바꾼다 (Audio Transcriptions).
   * 녹음과 변환 결과는 메모리에서만 다루고 로그·오류에 남기지 않는다.
   */
  async transcribe(
    data: Buffer,
    contentType: string,
    opts: { prompt?: string; timeoutMs: number },
  ): Promise<string> {
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(data)], { type: contentType }),
      `answer.${AUDIO_EXTENSIONS[contentType] ?? 'webm'}`,
    );
    form.append('model', process.env.OPENAI_STT_MODEL || DEFAULT_STT_MODEL);
    form.append('language', 'ko');
    form.append('response_format', 'json');
    if (opts.prompt) form.append('prompt', opts.prompt);
    // Content-Type(multipart 경계)는 fetch가 FormData에 맞춰 붙인다.
    const response = await this.post(
      '/audio/transcriptions',
      { body: form },
      opts.timeoutMs,
    );
    try {
      const body = (await response.json()) as { text?: unknown };
      if (typeof body.text !== 'string') {
        this.logger.error('OpenAI returned no transcription text');
        throw upstreamError();
      }
      return body.text.trim();
    } catch (error) {
      if (error instanceof AuthError) throw error;
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw upstreamTimeout();
      this.logger.error('OpenAI response was not valid JSON');
      throw upstreamError();
    }
  }

  /** 키·주소·타임아웃을 붙여 POST하고, 실패는 502·504로 바꾼다. 상태 코드만 로그에 남긴다. */
  private async post(
    path: string,
    init: { headers?: Record<string, string>; body: string | FormData },
    timeoutMs: number,
  ): Promise<Response> {
    const key = readSecretEnv('OPENAI_API_KEY');
    if (!key) {
      this.logger.error('OPENAI_API_KEY is not configured');
      throw upstreamError();
    }
    const base = (process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL).replace(
      /\/+$/,
      '',
    );
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, ...init.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        body: init.body,
      });
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      )
        throw upstreamTimeout();
      this.logger.error(`OpenAI request failed: ${(error as Error).name}`);
      throw upstreamError();
    }
    if (!response.ok) {
      await response.body?.cancel();
      this.logger.error(`OpenAI responded ${response.status}`);
      throw upstreamError();
    }
    return response;
  }
}
