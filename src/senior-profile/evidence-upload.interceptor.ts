import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
  type Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { invalid } from '../org-jobs/org-jobs.input.js';
import { EVIDENCE_MAX_BYTES } from './evidence-ocr.js';
import { fileTooLarge } from './senior-profile.input.js';

// multer 기본값은 메모리 저장이라 사진을 디스크에 임시로 남기지 않는다.
const Multer = FileInterceptor('file', {
  limits: { fileSize: EVIDENCE_MAX_BYTES, files: 1, fields: 5 },
}) as Type<NestInterceptor>;

/** multer 오류를 명세의 오류 형식(413 FILE_TOO_LARGE, 422)으로 바꾼다. */
@Injectable()
export class EvidenceUploadInterceptor implements NestInterceptor {
  private readonly multer = new Multer();

  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await this.multer.intercept(context, next);
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw fileTooLarge();
      if (error instanceof HttpException && error.getStatus() === 400)
        invalid('file', '사진을 file 파트에 1장만 올려 주세요.');
      throw error;
    }
  }
}
