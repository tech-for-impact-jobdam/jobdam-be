import { Logger } from '@nestjs/common';
import { OpenAiClient } from './openai.client.js';

// 테스트용 가상 답변. 실존 인물과 관계없다.
const SPOKEN = '학교 급식실에서 조리 보조로 일했어요';
const audio = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);

describe('OpenAiClient', () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-only');
    vi.stubEnv('OPENAI_API_KEY_FILE', '');
    vi.stubEnv('OPENAI_BASE_URL', '');
    vi.stubEnv('OPENAI_STT_MODEL', '');
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    fetch.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const sent = () => {
    const [url, init] = fetch.mock.calls[0];
    return { url, init: init!, form: init!.body as FormData };
  };
  const logs = () => JSON.stringify(logged.mock.calls);

  it('multipart로 녹음·모델·언어·질문 문구를 보내고 앞뒤 공백을 지운다', async () => {
    fetch.mockResolvedValueOnce(Response.json({ text: `  ${SPOKEN} \n` }));
    const text = await new OpenAiClient().transcribe(audio, 'audio/webm', {
      prompt: '예전에는 어떤 일을 하셨나요?',
      timeoutMs: 30_000,
    });
    expect(text).toBe(SPOKEN);
    const { url, init, form } = sent();
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(init.headers).toEqual({ Authorization: 'Bearer sk-test-only' });
    expect(init.redirect).toBe('error');
    expect(form.get('model')).toBe('gpt-4o-mini-transcribe');
    expect(form.get('language')).toBe('ko');
    expect(form.get('response_format')).toBe('json');
    expect(form.get('prompt')).toBe('예전에는 어떤 일을 하셨나요?');
    const file = form.get('file') as File;
    expect(file.name).toBe('answer.webm');
    expect(file.type).toBe('audio/webm');
    expect(Buffer.from(await file.arrayBuffer())).toEqual(audio);
  });

  it('질문 문구가 없으면 prompt를 보내지 않고, 모델은 환경 변수로 바꾼다', async () => {
    vi.stubEnv('OPENAI_STT_MODEL', 'gpt-4o-transcribe');
    fetch.mockResolvedValueOnce(Response.json({ text: '' }));
    const text = await new OpenAiClient().transcribe(audio, 'audio/mp4', {
      timeoutMs: 30_000,
    });
    // 말소리가 없으면 빈 문자열을 그대로 돌려준다.
    expect(text).toBe('');
    const { form } = sent();
    expect(form.has('prompt')).toBe(false);
    expect(form.get('model')).toBe('gpt-4o-transcribe');
    expect((form.get('file') as File).name).toBe('answer.m4a');
  });

  it.each([401, 500])(
    '%i 응답은 502로 바꾸고 상태 코드만 남긴다',
    async (status) => {
      fetch.mockResolvedValueOnce(
        Response.json({ error: { message: SPOKEN } }, { status }),
      );
      await expect(
        new OpenAiClient().transcribe(audio, 'audio/webm', { timeoutMs: 1000 }),
      ).rejects.toMatchObject({
        status: 502,
        response: { code: 'UPSTREAM_ERROR', details: { retryable: true } },
      });
      expect(logged).toHaveBeenCalledWith(`OpenAI responded ${status}`);
      expect(logs()).not.toContain(SPOKEN);
    },
  );

  it('시간이 넘으면 504', async () => {
    fetch.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    await expect(
      new OpenAiClient().transcribe(audio, 'audio/webm', { timeoutMs: 1 }),
    ).rejects.toMatchObject({
      status: 504,
      response: { code: 'UPSTREAM_TIMEOUT', details: { retryable: true } },
    });
  });

  it('text가 없는 응답이나 키 미설정은 502이고 인식 결과를 로그에 남기지 않는다', async () => {
    fetch.mockResolvedValueOnce(Response.json({ transcript: SPOKEN }));
    await expect(
      new OpenAiClient().transcribe(audio, 'audio/webm', { timeoutMs: 1000 }),
    ).rejects.toMatchObject({ status: 502 });

    vi.stubEnv('OPENAI_API_KEY', '');
    await expect(
      new OpenAiClient().transcribe(audio, 'audio/webm', { timeoutMs: 1000 }),
    ).rejects.toMatchObject({ status: 502 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(logs()).not.toContain(SPOKEN);
    expect(logs()).not.toContain('sk-test-only');
  });

  it('json()은 공통 처리로 바꾼 뒤에도 같은 요청을 보낸다', async () => {
    fetch.mockResolvedValueOnce(
      Response.json({
        choices: [
          { finish_reason: 'stop', message: { content: '{"ok":true}' } },
        ],
      }),
    );
    const output = await new OpenAiClient().json({
      name: 'probe',
      system: 's',
      user: 'u',
      schema: { type: 'object' },
      timeoutMs: 1000,
    });
    expect(output).toEqual({ ok: true });
    const { url, init } = sent();
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers).toEqual({
      Authorization: 'Bearer sk-test-only',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'gpt-5-mini',
      reasoning_effort: 'low',
    });
  });
});
