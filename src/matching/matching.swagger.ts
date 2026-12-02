import { ApiOkResponse } from '@nestjs/swagger';

const ok = (description: string) => ApiOkResponse({ description });

export const TargetsDocs = () => ok('매칭 대상 시니어와 일자리 목록');
export const CreateRunDocs = () => ok('임시 mock 매칭 실행 결과');
export const RunsDocs = () => ok('매칭 실행 목록');
export const RunDocs = () => ok('매칭 실행 상세와 선택 대상');
export const CandidatesDocs = () => ok('매칭 후보 목록');
export const CandidateDocs = () => ok('매칭 후보 상세와 추천 근거');
export const PatchCandidateDocs = () => ok('후보 조합 제외·복구 결과');
export const ResultsDocs = () => ok('가배정·미배정 결과 목록');
export const ResultDocs = () => ok('가배정 결과 상세');
export const ConfirmationDocs = () => ok('개별 결과 확인 결과');
export const ReviewDocs = () => ok('전체 결과 확인 완료 결과');
export const ApprovalDocs = () => ok('전체 배치안 승인 결과');
export const OffersDocs = () => ok('일괄 제안 전달 결과');
export const OfferListDocs = () => ok('제안 응답 현황');
