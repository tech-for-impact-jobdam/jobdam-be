import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { readSecretEnv } from '../db/database.config.js';
import { smsUnavailable } from './auth-error.js';

@Injectable()
export class SmsService {
  async send(phone: string, code: string): Promise<void> {
    const apiKey = readSecretEnv('SOLAPI_API_KEY');
    const secret = readSecretEnv('SOLAPI_API_SECRET');
    const from = process.env.SOLAPI_SENDER;
    if (!apiKey || !secret || !from) throw smsUnavailable();
    const date = new Date().toISOString();
    const salt = randomBytes(16).toString('hex');
    const signature = createHmac('sha256', secret)
      .update(date + salt)
      .digest('hex');
    const response = await fetch(
      'https://api.solapi.com/messages/v4/send-many/detail',
      {
        method: 'POST',
        headers: {
          Authorization: `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          messages: [
            {
              from,
              to: phone,
              type: 'SMS',
              text: `[JOB담] 인증번호 ${code} (3분 이내 입력)`,
            },
          ],
        }),
      },
    );
    if (!response.ok) throw smsUnavailable();
    const result = (await response.json()) as {
      failedMessageList?: unknown[];
      groupInfo?: { count?: { registeredSuccess?: number } };
    };
    if (
      result.failedMessageList?.length !== 0 ||
      result.groupInfo?.count?.registeredSuccess !== 1
    )
      throw smsUnavailable();
  }
}
