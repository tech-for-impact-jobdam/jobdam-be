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

const str: SchemaObject = { type: 'string' };
const errorInfo = {
  400: ['INVALID_JSON', '요청 본문의 JSON 형식 오류'],
  401: ['UNAUTHENTICATED', '로그인이 필요합니다.'],
  403: ['FORBIDDEN', '시니어 계정이 필요합니다.'],
  404: ['NOT_FOUND', '대상을 찾을 수 없습니다.'],
  409: ['PROFILE_NOT_CREATED', '이름을 먼저 저장해 프로필을 만들어 주세요.'],
  422: ['VALIDATION_ERROR', '입력한 값을 확인해 주세요.'],
} as const;
type Status = keyof typeof errorInfo;

function error(status: Status, codes: string[] = [errorInfo[status][0]]) {
  const [, message] = errorInfo[status];
  const details =
    status === 422
      ? objectSchema({
          fieldErrors: {
            type: 'array',
            items: objectSchema({ field: str, reason: str }),
          },
        })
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
