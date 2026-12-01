import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { EXPERIENCE_TYPES } from '../db/enums.js';
import { idSchema, objectSchema } from '../org-jobs/org-jobs.contract.js';
import * as contract from './senior-profile.contract.js';
import { AUDIO_TOO_LARGE, AUDIO_UNSUPPORTED } from './senior-profile.input.js';

const str: SchemaObject = { type: 'string' };
const errorInfo = {
  400: ['INVALID_JSON', '요청 본문의 JSON 형식 오류'],
  401: ['UNAUTHENTICATED', '로그인이 필요합니다.'],
  403: ['FORBIDDEN', '시니어 계정이 필요합니다.'],
  404: ['NOT_FOUND', '대상을 찾을 수 없습니다.'],
  409: ['PROFILE_NOT_CREATED', '이름을 먼저 저장해 프로필을 만들어 주세요.'],
  413: ['FILE_TOO_LARGE', '사진은 10MB 이하로 올려 주세요.'],
  415: ['UNSUPPORTED_FILE_TYPE', 'JPG·PNG·WEBP·HEIC 사진만 올릴 수 있습니다.'],
  422: ['VALIDATION_ERROR', '입력한 값을 확인해 주세요.'],
  502: ['UPSTREAM_ERROR', 'AI 응답을 받지 못했습니다. 다시 시도해 주세요.'],
  504: ['UPSTREAM_TIMEOUT', 'AI 응답이 늦어지고 있습니다. 다시 시도해 주세요.'],
} as const;
type Status = keyof typeof errorInfo;

function error(
  status: Status,
  codes: string[] = [errorInfo[status][0]],
  message: string = errorInfo[status][1],
) {
  const details =
    status === 422
      ? objectSchema({
          fieldErrors: {
            type: 'array',
            items: objectSchema({ field: str, reason: str }),
          },
        })
      : status === 502 || status === 504
        ? objectSchema({ retryable: { type: 'boolean', enum: [true] } })
        : { type: 'object', additionalProperties: true };
  return ApiResponse({
    status,
    description: codes.length > 1 ? codes.join(' · ') : message,
    schema: {
      ...objectSchema({
        code: { type: 'string', enum: codes },
        message: str,
        details,
        requestId: str,
      }),
      example: {
        code: codes[0],
        message,
        details:
          status === 422
            ? {
                fieldErrors: [
                  {
                    field: 'answers[0].level',
                    reason: '허용된 값과 필수 조건을 확인해 주세요.',
                  },
                ],
              }
            : status === 502 || status === 504
              ? { retryable: true }
              : {},
        requestId: 'req_example_01',
      },
    },
  });
}
const ok = (status: number, description: string, schema: SchemaObject) =>
  ApiResponse({ status, description, schema });
const body = (schema: SchemaObject) => ApiBody({ required: true, schema });
const login = [error(401), error(403)];
const idParam = ApiParam({ name: 'id', schema: idSchema, example: '7' });

export const QuestionsDocs = () =>
  applyDecorators(
    ...login,
    ok(
      200,
      '문항 → 질문 페이지 → 항목 → 보기 순서의 질문 정의. options는 SINGLE_CHOICE에만 있습니다.',
      contract.questionsResponse,
    ),
  );
export const RegionsDocs = () =>
  applyDecorators(
    ...login,
    ok(
      200,
      '근무지역 목록. dong이 빈 문자열이면 구 전체입니다.',
      contract.regionsResponse,
    ),
  );
export const ProfileDocs = () =>
  applyDecorators(
    ...login,
    ok(
      200,
      '내 입력 현황 전체. 프로필이 없으면 profileId가 null이고 phone만 채웁니다. answers에 없는 항목은 미응답입니다.',
      contract.profileResponse,
    ),
  );
export const BasicInfoDocs = () =>
  applyDecorators(
    body(contract.basicInfoBody),
    ...login,
    error(400),
    error(409, ['PROFILE_NOT_CREATED', 'PROFILE_CONFLICT']),
    error(422),
    ok(
      200,
      '보낸 키만 바뀝니다. 빈 본문이면 바꾸지 않고 현재 값을 돌려줍니다. 프로필이 없으면 name을 보낼 때 만듭니다. 전화번호는 바꿀 수 없습니다.',
      contract.basicInfoResponse,
    ),
  );
export const ConsentsDocs = () =>
  applyDecorators(
    body(contract.consentsBody),
    ...login,
    error(400),
    error(409),
    error(422),
    ok(
      200,
      'true면 현재 시각을, false면 null을 저장합니다. 이미 동의한 항목은 시각을 유지합니다.',
      contract.consentsResponse,
    ),
  );
export const WorkRegionDocs = () =>
  applyDecorators(
    body(contract.regionsBody),
    ...login,
    error(400),
    error(409),
    error(422),
    ok(200, '희망 근무지역 전체를 교체합니다.', contract.workRegionResponse),
  );
export const AnswersDocs = () =>
  applyDecorators(
    body(contract.answersBody),
    ...login,
    error(400),
    error(409),
    error(422),
    ok(
      200,
      '같은 항목은 덮어씁니다. 복수 선택 질문은 그 질문의 항목을 모두 보내야 하고, 앞 항목 때문에 묻지 않는 딸린 항목은 거부하며 기존 응답을 지웁니다.',
      contract.answersResponse,
    ),
  );
export const InterviewStateDocs = () =>
  applyDecorators(
    ...login,
    ok(
      200,
      '이어하기 위치. 말하기 질문은 질문별 최신 답변 기준, nextQuestionCode는 응답하지 않은 첫 항목의 질문 코드입니다.',
      contract.interviewStateResponse,
    ),
  );
export const InterviewCreateDocs = () =>
  applyDecorators(
    body(contract.interviewBody),
    error(401),
    error(403, ['FORBIDDEN', 'CONSENT_REQUIRED']),
    error(400),
    error(409),
    error(422),
    ok(
      201,
      '답변 원문을 저장합니다. 같은 질문에 다시 답하면 새 행이 추가됩니다.',
      contract.interviewCreatedResponse,
    ),
  );
export const FollowUpDocs = () =>
  applyDecorators(
    body(contract.followUpBody),
    error(401),
    error(403, ['FORBIDDEN', 'CONSENT_REQUIRED']),
    error(400),
    error(409),
    error(422),
    error(502),
    error(504),
    ok(
      200,
      '추가 질문 하나를 만들고 저장하지 않습니다. 더 물을 것이 없거나 turns가 2건이면 null입니다. 502·504면 추가 질문 없이 다음으로 넘어갑니다.',
      contract.followUpResponse,
    ),
  );
export const ExtractDocs = () =>
  applyDecorators(
    ApiBody({ required: false, schema: contract.extractBody }),
    error(401),
    error(403, ['FORBIDDEN', 'CONSENT_REQUIRED']),
    error(400),
    error(404),
    error(409),
    error(422),
    error(502),
    error(504),
    ok(
      200,
      '원문에서 경력·응답 후보를 뽑고 후보는 저장하지 않습니다. 처리한 답변은 DONE, 실패하면 FAILED가 되고 502·504를 돌려줍니다. 처리할 답변이 없으면 빈 배열입니다. 20초 제한.',
      contract.extractResponse,
    ),
  );
export const ExperienceListDocs = () =>
  applyDecorators(
    ApiQuery({
      name: 'type',
      required: false,
      schema: { type: 'string', example: 'CAREER,LIFE' },
      description: `${EXPERIENCE_TYPES.join(' · ')} 중 쉼표로 여러 개`,
    }),
    ...login,
    error(409),
    error(422),
    ok(
      200,
      '유형 순, 같은 유형 안에서는 최신순. 기관·엑셀이 넣은 행도 포함합니다.',
      contract.experiencesResponse,
    ),
  );
export const ExperienceCreateDocs = () =>
  applyDecorators(
    body(contract.experiencesCreateBody),
    ...login,
    error(400),
    error(409),
    error(422),
    ok(
      201,
      '1~20건을 한 번에 추가합니다.',
      contract.experiencesCreatedResponse,
    ),
  );
export const ExperienceUpdateDocs = () =>
  applyDecorators(
    idParam,
    body(contract.experiencePatchBody),
    ...login,
    error(400),
    error(404),
    error(409),
    error(422),
    ok(
      200,
      '보낸 키만 바꿉니다. 빈 본문이면 현재 값을 돌려줍니다.',
      contract.experienceUpdatedResponse,
    ),
  );
export const ExperienceRemoveDocs = () =>
  applyDecorators(
    idParam,
    ...login,
    error(404),
    error(409),
    ok(200, '경험을 삭제합니다.', contract.completenessResponse),
  );

export const EvidenceUploadDocs = () =>
  applyDecorators(
    ApiBody({ required: true, schema: contract.evidenceUploadBody }),
    ...login,
    error(409),
    error(413),
    error(415),
    error(422),
    ok(
      201,
      '사진을 저장하고 글자 인식 후보를 돌려줍니다. 후보와 인식 결과는 저장하지 않습니다. 글자 인식이 실패해도 업로드는 성공이고 ocr.status가 FAILED입니다. expiresAt까지 경험에 붙이지 않으면 지웁니다.',
      contract.evidenceUploadResponse,
    ),
  );
export const TranscribeDocs = () =>
  applyDecorators(
    ApiBody({ required: true, schema: contract.transcribeBody }),
    error(401),
    error(403, ['FORBIDDEN', 'CONSENT_REQUIRED']),
    error(409),
    error(413, undefined, AUDIO_TOO_LARGE),
    error(415, undefined, AUDIO_UNSUPPORTED),
    error(422),
    error(502),
    error(504),
    ok(
      200,
      '녹음을 글자로 바꿔 돌려줍니다. 녹음과 결과는 저장하지 않습니다. text가 빈 문자열이면 말소리를 알아듣지 못한 것이라 다시 녹음하도록 안내합니다. 502·504면 다시 시도하거나 글자로 입력하게 합니다.',
      contract.transcribeResponse,
    ),
  );
export const EvidenceOcrDocs = () =>
  applyDecorators(
    ApiParam({
      name: 'fileKey',
      schema: { type: 'string', pattern: '^ev_[0-9a-f]{32}$' },
      example: 'ev_8f3c1a0b2d4e6f708192a3b4c5d6e7f8',
    }),
    ...login,
    error(404),
    error(409),
    error(415, ['UNSUPPORTED_FILE_TYPE']),
    error(502),
    error(504),
    ok(
      200,
      '올려 둔 사진으로 글자 인식만 다시 합니다. 본문은 없습니다. 실패하면 502·504, 파일이 없거나 만료됐으면 404, WEBP·HEIC는 415입니다.',
      contract.evidenceOcrResponse,
    ),
  );
export const EvidenceFileDocs = () =>
  applyDecorators(
    idParam,
    ...login,
    error(404),
    error(409),
    ApiResponse({
      status: 200,
      description:
        '증빙 사진 원본. Content-Type은 저장된 형식이고 Cache-Control은 private, no-store입니다.',
      content: Object.fromEntries(
        ['image/jpeg', 'image/png', 'image/webp', 'image/heic'].map((type) => [
          type,
          { schema: { type: 'string', format: 'binary' } },
        ]),
      ),
    }),
  );
