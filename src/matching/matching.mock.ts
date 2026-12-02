import { Injectable } from '@nestjs/common';
import type { createRun, listQuery, offer, patchCandidate } from './matching.input.js';

type RunInput = ReturnType<typeof createRun>;
type Run = RunInput & { id: number; organizationId: number; status: 'COMPLETED'; createdAt: string; completedAt: string };
type Candidate = { id: number; seniorId: number; jobId: number; runId: number; feasibility: 'FEASIBLE' | 'REVIEW' | 'INFEASIBLE'; fitScore: number; isExcluded: boolean; exclusionReason: string | null; exclusionNote: string | null };
type Result = { id: number; runId: number; seniorId: number; jobId: number | null; outcome: 'ASSIGNED' | 'UNASSIGNED'; score: number | null; isReviewed: boolean };
type Offer = { id: number; runId: number; seniorId: number; jobId: number; status: 'PENDING_APPROVAL' | 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'CANCELED'; responseDeadline: string | null; rejectReason: string | null };

const now = () => new Date().toISOString();
const id = (value: number) => String(value);

@Injectable()
export class MatchingMockService {
  private nextRun = 1000;
  private readonly runs = new Map<number, Run>();
  private readonly candidates = new Map<number, Candidate[]>();
  private readonly results = new Map<number, Result[]>();
  private readonly offers = new Map<number, Offer[]>();

  targets() {
    return {
      recruitmentId: '101', programType: 'PUBLIC_SERVICE', selectableSeniorCount: 3, selectableJobCapacity: 3,
      seniors: [
        { id: '12', name: '김어르신', employeeNumber: 'S-101', officialScore: 90, selectable: true },
        { id: '15', name: '이 어르신', employeeNumber: 'S-102', officialScore: 86, selectable: true },
        { id: '20', name: '박 어르신', employeeNumber: 'S-103', officialScore: 82, selectable: true },
      ],
      jobs: [
        { id: '31', jobNumber: 'J-01', title: '복지관 안내', remainingCapacity: 2, selectable: true },
        { id: '42', jobNumber: 'J-02', title: '도서관 정리', remainingCapacity: 1, selectable: true },
      ], nextSeniorCursor: null, nextJobCursor: null,
    };
  }

  create(org: number, input: RunInput) {
    const runId = this.nextRun++;
    const timestamp = now();
    const run: Run = { ...input, id: runId, organizationId: org, status: 'COMPLETED', createdAt: timestamp, completedAt: timestamp };
    this.runs.set(runId, run);
    const candidates: Candidate[] = input.seniorIds.flatMap((seniorId, seniorIndex) => input.jobIds.map((jobId, jobIndex) => ({ id: runId * 100000 + seniorId * 100 + jobId, seniorId, jobId, runId, feasibility: (seniorIndex === 2 && jobIndex === 1 ? 'REVIEW' : 'FEASIBLE'), fitScore: Math.max(60, 90 - seniorIndex * 5 - jobIndex * 3), isExcluded: false, exclusionReason: null, exclusionNote: null })));
    this.candidates.set(runId, candidates);
    if (input.operation !== 'CHECK') {
      this.results.set(runId, input.seniorIds.map((seniorId, index) => { const candidate = candidates[index % candidates.length]; return { id: runId * 1000 + seniorId, runId, seniorId, jobId: candidate?.jobId ?? null, outcome: candidate ? 'ASSIGNED' : 'UNASSIGNED', score: candidate?.fitScore ?? null, isReviewed: false }; }));
    } else this.results.set(runId, []);
    this.offers.set(runId, []);
    return { runId: id(runId), parentRunId: input.parentRunId === null ? null : id(input.parentRunId), recruitmentId: id(input.recruitmentId), operation: input.operation, status: run.status, seniorCount: input.seniorIds.length, jobCount: input.jobIds.length, mock: true };
  }

  runsList(query: ReturnType<typeof listQuery>) { return { items: [...this.runs.values()].slice(-query.limit).reverse().map((r) => this.serializeRun(r)), nextCursor: null }; }
  run(runId: number) { const run = this.runs.get(runId); return run ? { ...this.serializeRun(run), seniorIds: run.seniorIds.map(id), jobIds: run.jobIds.map(id) } : { runId: id(runId), status: 'COMPLETED', operation: 'CHECK', recruitmentId: '101', seniorCount: 3, jobCount: 2, seniorIds: [], jobIds: [], mock: true }; }

  candidatesList(runId: number, query: ReturnType<typeof listQuery>) { const rows = (this.candidates.get(runId) ?? []).filter((c) => !query.q || String(c.seniorId).includes(query.q) || String(c.jobId).includes(query.q)).slice(0, query.limit); return { items: rows.map((c) => this.serializeCandidate(c)), summary: { feasibleSeniorCount: rows.filter((c) => c.feasibility === 'FEASIBLE').length, infeasibleSeniorCount: rows.filter((c) => c.feasibility === 'INFEASIBLE').length, reviewSeniorCount: rows.filter((c) => c.feasibility === 'REVIEW').length, totalCandidateCount: rows.length }, nextCursor: null }; }
  candidate(runId: number, candidateId: number) { const c = (this.candidates.get(runId) ?? []).find((row) => row.id === candidateId) ?? { id: candidateId, runId, seniorId: 12, jobId: 31, feasibility: 'FEASIBLE' as const, fitScore: 85, isExcluded: false, exclusionReason: null, exclusionNote: null }; return { ...this.serializeCandidate(c), detail: { reasons: ['희망 지역과 근무 조건이 일치합니다.'], unmet: [], toCheck: ['mock response'] }, commute: { durationMinutes: 25, routeMode: 'TRANSIT' }, mock: true }; }
  patchCandidate(runId: number, candidateId: number, input: ReturnType<typeof patchCandidate>) { const rows = this.candidates.get(runId) ?? []; const c = rows.find((row) => row.id === candidateId); if (c) Object.assign(c, input); return { runId: id(runId), candidateId: id(candidateId), ...input, updatedAt: now(), mock: true }; }

  resultsList(runId: number, query: ReturnType<typeof listQuery>) { const rows = (this.results.get(runId) ?? []).slice(0, query.limit); const assigned = rows.filter((r) => r.outcome === 'ASSIGNED'); return { items: rows.map((r) => ({ resultId: id(r.id), candidateId: r.jobId === null ? null : id(runId * 100000 + r.seniorId * 100 + r.jobId), senior: { id: id(r.seniorId), name: `시니어 ${r.seniorId}` }, job: r.jobId === null ? null : { id: id(r.jobId), title: `일자리 ${r.jobId}` }, outcome: r.outcome, score: r.score, isReviewed: r.isReviewed, detail: { reasons: ['mock response'] } })), summary: { assigned: assigned.length, unassigned: rows.length - assigned.length, jobTotals: [...new Set(assigned.map((r) => r.jobId).filter((v): v is number => v !== null))].map((jobId) => ({ jobId: id(jobId), title: `일자리 ${jobId}`, assigned: assigned.filter((r) => r.jobId === jobId).length, capacity: 30, remaining: Math.max(0, 30 - assigned.filter((r) => r.jobId === jobId).length) })) }, nextCursor: null }; }
  result(runId: number, resultId: number) { const row = (this.results.get(runId) ?? []).find((r) => r.id === resultId) ?? { id: resultId, runId, seniorId: 12, jobId: 31, outcome: 'ASSIGNED' as const, score: 85, isReviewed: false }; return { resultId: id(row.id), candidateId: row.jobId === null ? null : id(runId * 100000 + row.seniorId * 100 + row.jobId), runId: id(runId), senior: { id: id(row.seniorId), name: `시니어 ${row.seniorId}`, employeeNumber: `S-${row.seniorId}` }, job: row.jobId === null ? null : { id: id(row.jobId), title: `일자리 ${row.jobId}` }, outcome: row.outcome, score: row.score, isReviewed: row.isReviewed, scoreBreakdown: { skill: 73, preference: 90, region: 100 }, detail: { reasons: ['공식 참여 자격 충족', '근무 일정 일치'], unmet: [], toCheck: ['mock response'] }, mock: true }; }
  confirm(runId: number, resultId: number) { const row = (this.results.get(runId) ?? []).find((r) => r.id === resultId); if (row) row.isReviewed = true; return { resultId: id(resultId), runId: id(runId), isReviewed: true, updatedAt: now(), mock: true }; }
  review(runId: number) { const rows = this.results.get(runId) ?? []; rows.forEach((r) => { r.isReviewed = true; }); return { runId: id(runId), reviewed: true, reviewedResultCount: rows.length, reviewedAt: now(), mock: true }; }
  approve(runId: number) { const rows = (this.results.get(runId) ?? []).filter((r) => r.outcome === 'ASSIGNED'); const offers = rows.map((r) => ({ id: r.id, runId, seniorId: r.seniorId, jobId: r.jobId!, status: 'PENDING_APPROVAL' as const, responseDeadline: null, rejectReason: null })); this.offers.set(runId, offers); return { runId: id(runId), approved: true, assignmentCount: offers.length, jobAssignmentStatus: 'PENDING_APPROVAL', approvedAt: now(), mock: true }; }
  sendOffers(runId: number, input: ReturnType<typeof offer>) { const rows = this.offers.get(runId) ?? []; rows.forEach((r) => { r.status = 'PROPOSED'; r.responseDeadline = input.responseDeadline.toISOString(); }); return { runId: id(runId), offerStatus: 'PROPOSED', offerCount: rows.length, responseDeadline: input.responseDeadline.toISOString(), mock: true }; }
  offerList(runId: number, query: ReturnType<typeof listQuery>) { const rows = (this.offers.get(runId) ?? []).slice(0, query.limit); return { items: rows.map((r) => ({ assignmentId: id(r.id), senior: { id: id(r.seniorId), name: `시니어 ${r.seniorId}` }, job: { id: id(r.jobId), title: `일자리 ${r.jobId}` }, status: r.status, responseDeadline: r.responseDeadline, rejectReason: r.rejectReason })), summary: { total: rows.length, pendingApproval: rows.filter((r) => r.status === 'PENDING_APPROVAL').length, proposed: rows.filter((r) => r.status === 'PROPOSED').length, accepted: rows.filter((r) => r.status === 'ACCEPTED').length, rejected: rows.filter((r) => r.status === 'REJECTED').length }, nextCursor: null }; }

  private serializeRun(r: Run) { return { runId: id(r.id), parentRunId: r.parentRunId === null ? null : id(r.parentRunId), recruitmentId: id(r.recruitmentId), operation: r.operation, status: r.status, seniorCount: r.seniorIds.length, jobCount: r.jobIds.length, createdAt: r.createdAt, completedAt: r.completedAt, mock: true }; }
  private serializeCandidate(c: Candidate) { return { candidateId: id(c.id), runId: id(c.runId), seniorId: id(c.seniorId), jobId: id(c.jobId), feasibility: c.feasibility, fitScore: c.fitScore, isExcluded: c.isExcluded, exclusionReason: c.exclusionReason, exclusionNote: c.exclusionNote }; }
}
