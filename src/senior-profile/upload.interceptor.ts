import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  mixin,
  type NestInterceptor,
  PayloadTooLargeException,
  type Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { invalid } from '../org-jobs/org-jobs.input.js';
import { AUDIO_MAX_BYTES } from './audio.js';
import { EVIDENCE_MAX_BYTES } from './evidence-ocr.js';
import { AUDIO_TOO_LARGE, fileTooLarge } from './senior-profile.input.js';

/**
 * file 파트 1개를 받는 업로드 인터셉터를 만든다.
 * multer 오류를 명세의 오류 형식(413 FILE_TOO_LARGE, 422)으로 바꾼다.
 */
function singleFileUpload(options: {
  maxBytes: number;
  tooLargeMessage?: string;
  invalidMessage: string;
}): Type<NestInterceptor> {
  // multer 기본값은 메모리 저장이라 파일을 디스크에 임시로 남기지 않는다.
  const Multer = FileInterceptor('file', {
    limits: { fileSize: options.maxBytes, files: 1, fields: 5 },
  }) as Type<NestInterceptor>;

  @Injectable()
  class SingleFileUploadInterceptor implements NestInterceptor {
    private readonly multer = new Multer();

    async intercept(context: ExecutionContext, next: CallHandler) {
      try {
        return await this.multer.intercept(context, next);
      } catch (error) {
        if (error instanceof PayloadTooLargeException)
          throw fileTooLarge(options.tooLargeMessage);
        if (error instanceof HttpException && error.getStatus() === 400)
          invalid('file', options.invalidMessage);
        throw error;
      }
    }
  }
  return mixin(SingleFileUploadInterceptor);
}

export const EvidenceUploadInterceptor = singleFileUpload({
  maxBytes: EVIDENCE_MAX_BYTES,
  invalidMessage: '사진을 file 파트에 1장만 올려 주세요.',
});

export const AudioUploadInterceptor = singleFileUpload({
  maxBytes: AUDIO_MAX_BYTES,
  tooLargeMessage: AUDIO_TOO_LARGE,
  invalidMessage: '녹음을 file 파트에 1개만 올려 주세요.',
});
