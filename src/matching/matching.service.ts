import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, like, or } from 'drizzle-orm';
import { AuthError } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  CAPACITY_HOLDING_ASSIGNMENT_STATUSES,
  type ProgramType,
} from '../db/enums.js';
import {
  job,
  jobAssignment,
  matchingCandidate,
  matchingResult,
  matchingRun,
  matchingRunCandidate,
  matchingRunJob,
  matchingRunSenior,
  orgStaff,
  recruitment,
  seniorProfile,
} from '../db/schema.js';
import type {
  createRun,
  listQuery,
  offer,
  patchCandidate,
} from './matching.input.js';
import { MatchingEngine } from './matching.engine.js';

type User = AuthenticatedRequest['user'];
const notFound = (message = '매칭 데이터를 찾을 수 없습니다.') =>
  new AuthError(404, 'NOT_FOUND', message);
const conflict = (code: string, message: string) =>
  new AuthError(409, code, message);
const out = (value: unknown) => {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'string')
    return String(value);
  return value;
};

@Injectable()
export class MatchingService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly engine: MatchingEngine,
  ) {}

  async staff(user: User) {
    if (user.role !== 'ORG_STAFF')
      throw new AuthError(403, 'FORBIDDEN', '기관 담당자 권한이 필요합니다.');
    const [row] = await this.db
      .select({ id: orgStaff.id, organizationId: orgStaff.organizationId })
      .from(orgStaff)
      .where(eq(orgStaff.memberId, user.memberId));
    if (!row)
      throw new AuthError(403, 'FORBIDDEN', '기관 담당자 권한이 필요합니다.');
    return row;
  }

  async targets(org: number, recruitmentId?: number) {
    const recruitments = await this.db
      .select({
        id: recruitment.id,
        code: recruitment.code,
        name: recruitment.name,
        programType: recruitment.programType,
      })
      .from(recruitment)
      .where(eq(recruitment.organizationId, org))
      .orderBy(desc(recruitment.id));
    const selectedProgramType: ProgramType | undefined =
      recruitmentId === undefined
        ? undefined
        : this.programTypeForRecruitment(recruitments, recruitmentId);
    const [seniors, jobs, activeAssignments] = await Promise.all([
      this.db
        .select({
          id: seniorProfile.id,
          name: seniorProfile.name,
          employeeNumber: seniorProfile.publicId,
          officialScore: seniorProfile.seniorSelection,
          programType: seniorProfile.programType,
          applicationStatus: seniorProfile.applicationStatus,
        })
        .from(seniorProfile)
        .where(
          and(
            eq(seniorProfile.organizationId, org),
            selectedProgramType === undefined
              ? undefined
              : eq(seniorProfile.programType, selectedProgramType),
          ),
        )
        .orderBy(asc(seniorProfile.id)),
      this.db
        .select({
          id: job.id,
          title: job.title,
          jobType: job.jobType,
          programType: job.programType,
          status: job.status,
          capacity: job.capacity,
          occupiedCount: job.occupiedCount,
        })
        .from(job)
        .where(
          and(
            eq(job.organizationId, org),
            selectedProgramType === undefined
              ? undefined
              : eq(job.programType, selectedProgramType),
          ),
        )
        .orderBy(asc(job.id)),
      this.db
        .select({ jobId: jobAssignment.jobId })
        .from(jobAssignment)
        .innerJoin(job, eq(job.id, jobAssignment.jobId))
        .where(
          and(
            eq(job.organizationId, org),
            inArray(jobAssignment.status, CAPACITY_HOLDING_ASSIGNMENT_STATUSES),
          ),
        ),
    ]);
    const activeCountByJob = new Map<number, number>();
    for (const assignment of activeAssignments) {
      activeCountByJob.set(
        assignment.jobId,
        (activeCountByJob.get(assignment.jobId) ?? 0) + 1,
      );
    }
    return {
      recruitments: recruitments.map((r) => ({ ...r, id: out(r.id) })),
      recruitmentId: recruitmentId === undefined ? null : out(recruitmentId),
      programType:
        recruitmentId === undefined
          ? null
          : selectedProgramType,
      selectableSeniorCount: seniors.filter(
        (senior) => senior.applicationStatus === 'SELECTED',
      ).length,
      selectableJobCapacity: jobs.reduce(
        (total, target) =>
          total +
          (target.status === 'OPEN'
            ? Math.max(
                0,
                target.capacity -
                  target.occupiedCount -
                  (activeCountByJob.get(target.id) ?? 0),
              )
            : 0),
        0,
      ),
      seniors: seniors.map((s) => ({
        ...s,
        id: out(s.id),
        employeeNumber: out(s.employeeNumber),
        officialScore: s.officialScore,
        selectable: s.applicationStatus === 'SELECTED',
      })),
      jobs: jobs.map((j) => ({
        ...j,
        id: out(j.id),
        remainingCapacity: Math.max(
          0,
          j.capacity - j.occupiedCount - (activeCountByJob.get(j.id) ?? 0),
        ),
        selectable:
          j.status === 'OPEN' &&
          Math.max(
            0,
            j.capacity -
              j.occupiedCount -
              (activeCountByJob.get(j.id) ?? 0),
          ) > 0,
      })),
    };
  }

  private programTypeForRecruitment(
    recruitments: Array<{ id: number; programType: ProgramType }>,
    recruitmentId: number,
  ): ProgramType {
    const recruitment = recruitments.find((item) => item.id === recruitmentId);
    if (!recruitment) throw notFound('모집 단위를 찾을 수 없습니다.');
    return recruitment.programType;
  }

  async create(
    org: number,
    staffId: number,
    input: ReturnType<typeof createRun>,
  ) {
    const [rec] = await this.db
      .select({ id: recruitment.id, programType: recruitment.programType })
      .from(recruitment)
      .where(
        and(
          eq(recruitment.id, input.recruitmentId),
          eq(recruitment.organizationId, org),
        ),
      );
    if (!rec) throw notFound('모집 단위를 찾을 수 없습니다.');
    const seniors = await this.db
      .select({
        id: seniorProfile.id,
        programType: seniorProfile.programType,
        applicationStatus: seniorProfile.applicationStatus,
      })
      .from(seniorProfile)
      .where(
        and(
          eq(seniorProfile.organizationId, org),
          inArray(seniorProfile.id, input.seniorIds),
        ),
      );
    const jobs = await this.db
      .select({
        id: job.id,
        programType: job.programType,
        status: job.status,
        capacity: job.capacity,
        occupiedCount: job.occupiedCount,
      })
      .from(job)
      .where(and(eq(job.organizationId, org), inArray(job.id, input.jobIds)));
    if (seniors.length !== input.seniorIds.length)
      throw notFound('소속 시니어를 찾을 수 없습니다.');
    if (jobs.length !== input.jobIds.length)
      throw notFound('소속 일자리를 찾을 수 없습니다.');
    const activeAssignments = await this.db
      .select({ jobId: jobAssignment.jobId })
      .from(jobAssignment)
      .where(
        and(
          inArray(jobAssignment.jobId, input.jobIds),
          inArray(jobAssignment.status, CAPACITY_HOLDING_ASSIGNMENT_STATUSES),
        ),
      );
    const activeCountByJob = new Map<number, number>();
    for (const assignment of activeAssignments)
      activeCountByJob.set(
        assignment.jobId,
        (activeCountByJob.get(assignment.jobId) ?? 0) + 1,
      );
    if (
      seniors.some((senior) => senior.programType !== rec.programType) ||
      jobs.some((target) => target.programType !== rec.programType)
    )
      throw new AuthError(
        422,
        'VALIDATION_ERROR',
        '시니어·일자리는 모집 단위와 동일한 사업유형이어야 합니다.',
      );
    if (seniors.some((senior) => senior.applicationStatus !== 'SELECTED'))
      throw new AuthError(
        422,
        'VALIDATION_ERROR',
        '선발된 시니어만 매칭 대상으로 선택할 수 있습니다.',
      );
    const unavailableJob = jobs.find(
      (target) =>
        target.status !== 'OPEN' ||
        (input.operation !== 'RECOMPUTE' &&
          target.capacity -
            target.occupiedCount -
            (activeCountByJob.get(target.id) ?? 0) <=
            0),
    );
    if (unavailableJob)
      throw new AuthError(
        422,
        'VALIDATION_ERROR',
        '모집 중이며 잔여 정원이 있는 일자리만 선택할 수 있습니다.',
      );
    if (input.operation === 'CHECK' && input.parentRunId !== null)
      throw new AuthError(
        422,
        'VALIDATION_ERROR',
        'CHECK에는 parentRunId를 사용할 수 없습니다.',
      );
    if (input.operation !== 'CHECK' && input.parentRunId === null)
      throw new AuthError(
        422,
        'VALIDATION_ERROR',
        `${input.operation}에는 parentRunId가 필요합니다.`,
      );
    if (input.parentRunId !== null) {
      const [parent] = await this.db
        .select({
          id: matchingRun.id,
          status: matchingRun.status,
          operation: matchingRun.operation,
        })
        .from(matchingRun)
        .where(
          and(
            eq(matchingRun.id, input.parentRunId),
            eq(matchingRun.organizationId, org),
            eq(matchingRun.recruitmentId, input.recruitmentId),
          ),
        );
      if (!parent) throw notFound('기준 실행을 찾을 수 없습니다.');
      if (parent.status !== 'COMPLETED')
        throw conflict(
          'PARENT_RUN_NOT_COMPLETED',
          '기준 실행이 완료되지 않았습니다.',
        );
      const validParentOperations =
        input.operation === 'OPTIMIZE' ? ['CHECK'] : ['OPTIMIZE', 'RECOMPUTE'];
      if (!validParentOperations.includes(parent.operation))
        throw conflict(
          'INVALID_PARENT_RUN',
          input.operation === 'OPTIMIZE'
            ? 'OPTIMIZE의 기준 실행은 CHECK여야 합니다.'
            : 'RECOMPUTE의 기준 실행은 OPTIMIZE 또는 RECOMPUTE여야 합니다.',
        );
    }
    const result = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(matchingRun)
        .values({
          organizationId: org,
          orgStaffId: staffId,
          recruitmentId: input.recruitmentId,
          operation: input.operation,
          parentRunId: input.parentRunId,
          seniorCount: seniors.length,
          jobCount: jobs.length,
        })
        .$returningId();
      const runId = inserted[0].id;
      await tx
        .insert(matchingRunSenior)
        .values(
          seniors.map((s) => ({ matchingRunId: runId, seniorProfileId: s.id })),
        );
      await tx
        .insert(matchingRunJob)
        .values(jobs.map((j) => ({ matchingRunId: runId, jobId: j.id })));
      return runId;
    });
    try {
      const execution = await this.engine.execute(
        result,
        input.recruitmentId,
        input.operation,
        input.seniorIds,
        input.jobIds,
        input.parentRunId,
      );
      await this.db.transaction(async (tx) => {
        await tx
          .delete(matchingRunSenior)
          .where(eq(matchingRunSenior.matchingRunId, result));
        if (execution.eligibleSeniorIds.length)
          await tx.insert(matchingRunSenior).values(
            execution.eligibleSeniorIds.map((seniorProfileId) => ({
              matchingRunId: result,
              seniorProfileId,
            })),
          );
        await tx
          .delete(matchingRunJob)
          .where(eq(matchingRunJob.matchingRunId, result));
        if (execution.availableJobIds.length)
          await tx.insert(matchingRunJob).values(
            execution.availableJobIds.map((jobId) => ({
              matchingRunId: result,
              jobId,
            })),
          );
        await tx
          .update(matchingRun)
          .set({
            status: 'COMPLETED',
            seniorCount: execution.eligibleSeniorIds.length,
            jobCount: execution.availableJobIds.length,
            completedAt: new Date(),
          })
          .where(eq(matchingRun.id, result));
      });
      return {
        runId: out(result),
        parentRunId: out(input.parentRunId),
        recruitmentId: out(input.recruitmentId),
        operation: input.operation,
        status: 'COMPLETED',
        seniorCount: execution.eligibleSeniorIds.length,
        jobCount: execution.availableJobIds.length,
        protectedSeniorCount: execution.protectedSeniorIds.length,
        ...execution,
      };
    } catch (error) {
      await this.db
        .update(matchingRun)
        .set({ status: 'FAILED' })
        .where(eq(matchingRun.id, result));
      throw error;
    }
  }

  async runs(org: number, query: ReturnType<typeof listQuery>) {
    const rows = await this.db
      .select()
      .from(matchingRun)
      .where(eq(matchingRun.organizationId, org))
      .orderBy(desc(matchingRun.id))
      .limit(query.limit);
    return {
      items: rows.map((r) => ({
        ...r,
        id: out(r.id),
        recruitmentId: out(r.recruitmentId),
        parentRunId: out(r.parentRunId),
      })),
      nextCursor: null,
    };
  }

  async run(org: number, runId: number) {
    const [row] = await this.db
      .select()
      .from(matchingRun)
      .where(
        and(eq(matchingRun.id, runId), eq(matchingRun.organizationId, org)),
      );
    if (!row) throw notFound();
    const [seniors, jobs] = await Promise.all([
      this.db
        .select({ id: matchingRunSenior.seniorProfileId })
        .from(matchingRunSenior)
        .where(eq(matchingRunSenior.matchingRunId, runId)),
      this.db
        .select({ id: matchingRunJob.jobId })
        .from(matchingRunJob)
        .where(eq(matchingRunJob.matchingRunId, runId)),
    ]);
    return {
      ...row,
      runId: out(row.id),
      recruitmentId: out(row.recruitmentId),
      parentRunId: out(row.parentRunId),
      seniorIds: seniors.map((item) => out(item.id)),
      jobIds: jobs.map((item) => out(item.id)),
    };
  }

  private async ownedRun(org: number, runId: number) {
    const [row] = await this.db
      .select()
      .from(matchingRun)
      .where(
        and(eq(matchingRun.id, runId), eq(matchingRun.organizationId, org)),
      );
    if (!row) throw notFound();
    return row;
  }

  async candidates(
    org: number,
    runId: number,
    query: ReturnType<typeof listQuery>,
  ) {
    await this.ownedRun(org, runId);
    const rows = await this.db
      .select({
        link: matchingRunCandidate,
        candidate: matchingCandidate,
        senior: seniorProfile,
        job,
      })
      .from(matchingRunCandidate)
      .innerJoin(
        matchingCandidate,
        eq(matchingCandidate.id, matchingRunCandidate.matchingCandidateId),
      )
      .innerJoin(
        seniorProfile,
        eq(seniorProfile.id, matchingCandidate.seniorProfileId),
      )
      .innerJoin(job, eq(job.id, matchingCandidate.jobId))
      .where(
        and(
          eq(matchingRunCandidate.matchingRunId, runId),
          query.q
            ? or(
                like(seniorProfile.name, `%${query.q}%`),
                like(seniorProfile.publicId, `%${query.q}%`),
              )
            : undefined,
        ),
      )
      .orderBy(desc(matchingCandidate.fitScore))
      .limit(query.limit);
    return {
      items: rows.map(({ link, candidate, senior, job: j }) => ({
        candidateId: out(candidate.id),
        runId: out(runId),
        senior: {
          id: out(senior.id),
          name: senior.name,
          employeeNumber: out(senior.publicId),
        },
        job: { id: out(j.id), title: j.title },
        feasibility: candidate.feasibility,
        fitScore: candidate.fitScore,
        isExcluded: link.isExcluded,
        exclusionReason: link.exclusionReason,
        exclusionNote: link.exclusionNote,
      })),
      nextCursor: null,
    };
  }

  async candidate(org: number, runId: number, candidateId: number) {
    await this.ownedRun(org, runId);
    const [row] = await this.db
      .select({
        link: matchingRunCandidate,
        candidate: matchingCandidate,
        senior: seniorProfile,
        job,
      })
      .from(matchingRunCandidate)
      .innerJoin(
        matchingCandidate,
        eq(matchingCandidate.id, matchingRunCandidate.matchingCandidateId),
      )
      .innerJoin(
        seniorProfile,
        eq(seniorProfile.id, matchingCandidate.seniorProfileId),
      )
      .innerJoin(job, eq(job.id, matchingCandidate.jobId))
      .where(
        and(
          eq(matchingRunCandidate.matchingRunId, runId),
          eq(matchingCandidate.id, candidateId),
        ),
      );
    if (!row) throw notFound('후보를 찾을 수 없습니다.');
    return {
      candidateId: out(row.candidate.id),
      runId: out(runId),
      senior: { id: out(row.senior.id), name: row.senior.name },
      job: { id: out(row.job.id), title: row.job.title },
      feasibility: row.candidate.feasibility,
      fitScore: row.candidate.fitScore,
      scoreBreakdown: row.candidate.detail,
      conditions: row.candidate.detail,
      isExcluded: row.link.isExcluded,
      exclusionReason: row.link.exclusionReason,
      exclusionNote: row.link.exclusionNote,
    };
  }

  async patchCandidate(
    org: number,
    runId: number,
    candidateId: number,
    input: ReturnType<typeof patchCandidate>,
  ) {
    await this.ownedRun(org, runId);
    const [link] = await this.db
      .select({ matchingRunId: matchingRunCandidate.matchingRunId })
      .from(matchingRunCandidate)
      .where(
        and(
          eq(matchingRunCandidate.matchingRunId, runId),
          eq(matchingRunCandidate.matchingCandidateId, candidateId),
        ),
      );
    if (!link) throw notFound('후보를 찾을 수 없습니다.');
    await this.db
      .update(matchingRunCandidate)
      .set(input)
      .where(
        and(
          eq(matchingRunCandidate.matchingRunId, runId),
          eq(matchingRunCandidate.matchingCandidateId, candidateId),
        ),
      );
    return {
      runId: out(runId),
      candidateId: out(candidateId),
      ...input,
      updatedAt: new Date().toISOString(),
    };
  }

  async results(
    org: number,
    runId: number,
    query: ReturnType<typeof listQuery>,
  ) {
    await this.ownedRun(org, runId);
    const rows = await this.db
      .select({ result: matchingResult, senior: seniorProfile, job })
      .from(matchingResult)
      .innerJoin(
        seniorProfile,
        eq(seniorProfile.id, matchingResult.seniorProfileId),
      )
      .leftJoin(job, eq(job.id, matchingResult.jobId))
      .where(
        and(
          eq(matchingResult.matchingRunId, runId),
          query.q
            ? or(
                like(seniorProfile.name, `%${query.q}%`),
                like(seniorProfile.publicId, `%${query.q}%`),
              )
            : undefined,
        ),
      )
      .orderBy(asc(matchingResult.id))
      .limit(query.limit);
    return {
      items: rows.map(({ result, senior, job: j }) => ({
        resultId: out(result.id),
        senior: { id: out(senior.id), name: senior.name },
        job: j ? { id: out(j.id), title: j.title } : null,
        outcome: result.outcome,
        score: result.score,
        detail: result.detail,
        isReviewed: result.isReviewed,
      })),
      nextCursor: null,
    };
  }

  async result(org: number, runId: number, resultId: number) {
    await this.ownedRun(org, runId);
    const [row] = await this.db
      .select({
        result: matchingResult,
        candidate: matchingCandidate,
        senior: seniorProfile,
        job,
      })
      .from(matchingResult)
      .innerJoin(
        seniorProfile,
        eq(seniorProfile.id, matchingResult.seniorProfileId),
      )
      .leftJoin(job, eq(job.id, matchingResult.jobId))
      .leftJoin(
        matchingCandidate,
        eq(matchingCandidate.id, matchingResult.matchingCandidateId),
      )
      .where(
        and(
          eq(matchingResult.matchingRunId, runId),
          eq(matchingResult.id, resultId),
        ),
      );
    if (!row) throw notFound('매칭 결과를 찾을 수 없습니다.');
    return {
      resultId: out(row.result.id),
      candidateId: out(row.result.matchingCandidateId),
      runId: out(runId),
      senior: {
        id: out(row.senior.id),
        name: row.senior.name,
        employeeNumber: out(row.senior.publicId),
      },
      job: row.job ? { id: out(row.job.id), title: row.job.title } : null,
      outcome: row.result.outcome,
      score: row.result.score,
      isReviewed: row.result.isReviewed,
      scoreBreakdown: row.candidate?.detail ?? null,
      detail: row.result.detail,
    };
  }

  async confirm(org: number, runId: number, resultId: number) {
    await this.ownedRun(org, runId);
    const changed = await this.db
      .update(matchingResult)
      .set({ isReviewed: true })
      .where(
        and(
          eq(matchingResult.id, resultId),
          eq(matchingResult.matchingRunId, runId),
        ),
      );
    if (changed[0].affectedRows === 0)
      throw notFound('매칭 결과를 찾을 수 없습니다.');
    return {
      resultId: out(resultId),
      runId: out(runId),
      isReviewed: true,
      updatedAt: new Date().toISOString(),
    };
  }

  async review(org: number, runId: number) {
    await this.ownedRun(org, runId);
    const pending = await this.db
      .select({ id: matchingResult.id })
      .from(matchingResult)
      .where(
        and(
          eq(matchingResult.matchingRunId, runId),
          eq(matchingResult.outcome, 'ASSIGNED'),
          eq(matchingResult.isReviewed, false),
        ),
      );
    if (pending.length)
      throw conflict(
        'UNREVIEWED_RESULTS',
        '확인하지 않은 배정 결과가 있습니다.',
      );
    const changed = await this.db
      .update(matchingResult)
      .set({ isReviewed: true })
      .where(eq(matchingResult.matchingRunId, runId));
    return {
      runId: out(runId),
      reviewed: true,
      reviewedResultCount: changed[0].affectedRows,
      reviewedAt: new Date().toISOString(),
    };
  }

  async approve(org: number, staffId: number, runId: number) {
    await this.ownedRun(org, runId);
    const results = await this.db
      .select({ result: matchingResult, senior: seniorProfile, job })
      .from(matchingResult)
      .innerJoin(
        seniorProfile,
        eq(seniorProfile.id, matchingResult.seniorProfileId),
      )
      .innerJoin(job, eq(job.id, matchingResult.jobId))
      .where(
        and(
          eq(matchingResult.matchingRunId, runId),
          eq(matchingResult.outcome, 'ASSIGNED'),
          eq(matchingResult.isReviewed, true),
        ),
      );
    if (!results.length)
      throw conflict('NO_APPROVABLE_RESULTS', '승인할 배정 결과가 없습니다.');
    await this.db.transaction(async (tx) => {
      for (const row of results)
        await tx.insert(jobAssignment).values({
          seniorProfileId: row.senior.id,
          jobId: row.job.id,
          matchingResultId: row.result.id,
          status: 'PENDING_APPROVAL',
          proposedBy: staffId,
          proposedAt: null,
          jobSnapshot: { title: row.job.title, capacity: row.job.capacity },
        });
    });
    return {
      runId: out(runId),
      approved: true,
      assignmentCount: results.length,
      jobAssignmentStatus: 'PENDING_APPROVAL',
      approvedAt: new Date().toISOString(),
    };
  }

  async offers(org: number, runId: number, input: ReturnType<typeof offer>) {
    await this.ownedRun(org, runId);
    const rows = await this.db
      .select({ id: jobAssignment.id })
      .from(jobAssignment)
      .innerJoin(
        matchingResult,
        eq(matchingResult.id, jobAssignment.matchingResultId),
      )
      .where(
        and(
          eq(matchingResult.matchingRunId, runId),
          eq(jobAssignment.status, 'PENDING_APPROVAL'),
        ),
      );
    if (!rows.length)
      throw conflict('NO_PENDING_APPROVAL', '제안할 배정이 없습니다.');
    await this.db
      .update(jobAssignment)
      .set({
        status: 'PROPOSED',
        responseDeadline: input.responseDeadline,
        proposalNote: input.proposalNote ?? null,
        proposedAt: new Date(),
      })
      .where(
        inArray(
          jobAssignment.id,
          rows.map((r) => r.id),
        ),
      );
    return {
      runId: out(runId),
      offerStatus: 'PROPOSED',
      offerCount: rows.length,
      responseDeadline: input.responseDeadline.toISOString(),
    };
  }

  async offerList(
    org: number,
    runId: number,
    query: ReturnType<typeof listQuery>,
  ) {
    await this.ownedRun(org, runId);
    const rows = await this.db
      .select({ assignment: jobAssignment, senior: seniorProfile, job })
      .from(jobAssignment)
      .innerJoin(
        matchingResult,
        eq(matchingResult.id, jobAssignment.matchingResultId),
      )
      .innerJoin(
        seniorProfile,
        eq(seniorProfile.id, jobAssignment.seniorProfileId),
      )
      .innerJoin(job, eq(job.id, jobAssignment.jobId))
      .where(
        and(
          eq(matchingResult.matchingRunId, runId),
          query.q
            ? or(
                like(seniorProfile.name, `%${query.q}%`),
                like(seniorProfile.publicId, `%${query.q}%`),
              )
            : undefined,
        ),
      )
      .orderBy(desc(jobAssignment.id))
      .limit(query.limit);
    return {
      items: rows.map(({ assignment, senior, job: j }) => ({
        assignmentId: out(assignment.id),
        senior: { id: out(senior.id), name: senior.name },
        job: { id: out(j.id), title: j.title },
        status: assignment.status,
        responseDeadline: assignment.responseDeadline?.toISOString() ?? null,
        rejectReason: assignment.rejectReason,
        rejectReasonNote: assignment.rejectReasonNote,
      })),
      nextCursor: null,
    };
  }
}
