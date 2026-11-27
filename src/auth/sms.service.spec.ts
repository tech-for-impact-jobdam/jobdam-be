import { createHmac } from 'node:crypto';
import { SmsService } from './sms.service.js';

describe('SOLAPI 발송 접수', () => {
  beforeEach(() => {
    vi.stubEnv('SOLAPI_API_KEY', 'test-key');
    vi.stubEnv('SOLAPI_API_SECRET', 'test-secret');
    vi.stubEnv('SOLAPI_SENDER', '0200000000');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('signs the request and accepts exactly one registered SMS', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        failedMessageList: [],
        groupInfo: { count: { registeredSuccess: 1 } },
      }),
    );
    vi.stubGlobal('fetch', send);
    await new SmsService().send('01000000000', '012345');
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('https://api.solapi.com/messages/v4/send-many/detail');
    const auth = new Headers(init?.headers).get('Authorization')!;
    const [, date, salt, signature] =
      /^HMAC-SHA256 apiKey=test-key, date=([^,]+), salt=([^,]+), signature=(.+)$/.exec(
        auth,
      )!;
    expect(signature).toBe(
      createHmac('sha256', 'test-secret')
        .update(date + salt)
        .digest('hex'),
    );
    if (typeof init?.body !== 'string') throw new Error('Expected JSON body');
    expect(JSON.parse(init.body).messages).toEqual([
      {
        from: '0200000000',
        to: '01000000000',
        type: 'SMS',
        text: '[JOB담] 인증번호 012345 (3분 이내 입력)',
      },
    ]);
  });
  it('rejects HTTP 200 with a failed message or missing acceptance count', async () => {
    for (const result of [
      { failedMessageList: [{ statusCode: '3040' }] },
      { failedMessageList: [], groupInfo: {} },
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(result)));
      await expect(
        new SmsService().send('01000000000', '111111'),
      ).rejects.toMatchObject({ status: 503 });
    }
  });
});
