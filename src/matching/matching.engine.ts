import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  job,
  jobAssignment,
  jobInterest,
  jobRequirementItem,
  matchingCandidate,
  matchingResult,
  matchingRunCandidate,
  matchingRun,
  profileItem,
  seniorExperience,
  seniorProfile,
  seniorProfileAnswer,
  seniorRegion,
} from '../db/schema.js';
import { CommuteService } from '../commute/commute.service.js';
import {
  RecommendationClient,
  type MatchingRequest,
} from '../recommendation/recommendation.client.js';

type CandidatePayload = {
  seniorId: number;
  jobId: number;
  feasibility: 'FEASIBLE' | 'REVIEW' | 'INFEASIBLE';
  fitScore: number | null;
  isExcluded: boolean;
  exclusionReason?: string | null;
  exclusionNote?: string | null;
  detail: Record<string, unknown>;
};

type ResultPayload = {
  seniorId: number;
  jobId: number | null;
  outcome: 'ASSIGNED' | 'UNASSIGNED';
  fitScore: number | null;
  detail: Record<string, unknown>;
};

type InheritedExclusion = {
  seniorId: number;
  jobId: number;
  exclusionReason: string | null;
  exclusionNote: string | null;
};

const scheduleDays = [
  ['WORK_DAY_MON', 'MON'],
  ['WORK_DAY_TUE', 'TUE'],
  ['WORK_DAY_WED', 'WED'],
  ['WORK_DAY_THU', 'THU'],
  ['WORK_DAY_FRI', 'FRI'],
  ['WORK_DAY_SAT', 'SAT'],
  ['WORK_DAY_SUN', 'SUN'],
] as const;

function normalizeScheduleAnswers(answers: Record<string, unknown>) {
  answers.WORK_SCHEDULE_DAYS = scheduleDays
    .filter(([code]) => answers[code] === true || answers[code] === 1)
    .map(([, day]) => day);

  const morning =
    answers.WORK_SLOT_MORNING === true || answers.WORK_SLOT_MORNING === 1;
  const afternoon =
    answers.WORK_SLOT_AFTERNOON === true || answers.WORK_SLOT_AFTERNOON === 1;
  const evening =
    answers.WORK_SLOT_EVENING === true || answers.WORK_SLOT_EVENING === 1;
  if (morning || afternoon || evening) {
    answers.WORK_START_TIME = morning ? '09:00' : afternoon ? '13:00' : '18:00';
    answers.WORK_END_TIME = evening ? '21:00' : afternoon ? '18:00' : '12:00';
  }
}

@Injectable()
export class MatchingEngine {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly commute: CommuteService,
    private readonly recommendation: RecommendationClient,
  ) {}

  async execute(
    runId: number,
    recruitmentId: number,
    operation: 'CHECK' | 'OPTIMIZE' | 'RECOMPUTE',
    seniorIds: number[],
    jobIds: number[],
    parentRunId: number | null,
  ) {
    const request = await this.buildRequest(
      runId,
      recruitmentId,
      seniorIds,
      jobIds,
      operation,
      parentRunId,
    );
    const protectedSeniorIds = request.seniors
      .filter((senior) =>
        this.hasProtectedAssignment(senior, operation, parentRunId),
      )
      .map((senior) => senior.id);
    const protectedSeniorIdSet = new Set(protectedSeniorIds);
    const eligibleSeniorIds = request.seniors
      .filter((senior) => !protectedSeniorIdSet.has(senior.id))
      .map((senior) => senior.id);
    const availableJobIds = request.jobs
      .filter((target) => this.remainingCapacity(target) > 0)
      .map((target) => target.id);
    const executableRequest: MatchingRequest = {
      ...request,
      seniors: request.seniors.filter(
        (senior) => !protectedSeniorIdSet.has(senior.id),
      ),
      jobs: request.jobs.filter((target) =>
        availableJobIds.includes(target.id),
      ),
    };
    const inheritedExclusions = parentRunId
      ? await this.parentExclusions(parentRunId)
      : [];
    const excludedPairs = inheritedExclusions.map(({ seniorId, jobId }) => ({
      seniorId,
      jobId,
    }));
    executableRequest.excludedPairs = excludedPairs;
    const exclusionMetadata = new Map(
      inheritedExclusions.map((pair) => [
        `${pair.seniorId}:${pair.jobId}`,
        pair,
      ]),
    );

    if (!executableRequest.seniors.length) {
      return {
        resultCount: 0,
        candidateCount: 0,
        protectedSeniorIds,
        eligibleSeniorIds,
        availableJobIds,
      };
    }

    if (!executableRequest.jobs.length) {
      const results: ResultPayload[] = executableRequest.seniors.map(
        (senior) => ({
          seniorId: senior.id,
          jobId: null,
          outcome: 'UNASSIGNED',
          fitScore: null,
          detail: {
            reasons: ['NO_AVAILABLE_JOB_CAPACITY'],
            unmatchedReason: 'NO_AVAILABLE_JOB_CAPACITY',
          },
        }),
      );
      if (operation !== 'CHECK')
        await this.persistResults(runId, executableRequest, results);
      return {
        resultCount: operation === 'CHECK' ? 0 : results.length,
        candidateCount: 0,
        protectedSeniorIds,
        eligibleSeniorIds,
        availableJobIds,
      };
    }

    let candidates: CandidatePayload[] = [];
    if (operation !== 'CHECK') {
      candidates = this.candidates(
        await this.recommendation.check(executableRequest),
      );
      await this.persistCandidates(
        runId,
        executableRequest,
        candidates,
        exclusionMetadata,
      );
    }
    if (operation === 'CHECK') {
      candidates = this.candidates(
        await this.recommendation.check(executableRequest),
      );
      await this.persistCandidates(
        runId,
        executableRequest,
        candidates,
        exclusionMetadata,
      );
      return {
        resultCount: 0,
        candidateCount: candidates.length,
        protectedSeniorIds,
        eligibleSeniorIds,
        availableJobIds,
      };
    }
    const results = this.results(
      await this.recommendation.optimize(executableRequest),
    );
    await this.persistResults(runId, executableRequest, results);
    return {
      resultCount: results.length,
      candidateCount: candidates.length,
      protectedSeniorIds,
      eligibleSeniorIds,
      availableJobIds,
    };
  }

  private hasProtectedAssignment(
    senior: { values: Record<string, unknown> },
    operation: 'CHECK' | 'OPTIMIZE' | 'RECOMPUTE',
    parentRunId: number | null,
  ) {
    const assignments = senior.values.assignments;
    return (
      Array.isArray(assignments) &&
      assignments.some((assignment) => {
        if (!assignment || typeof assignment !== 'object') return false;
        const value = assignment as {
          status?: string;
          matchingRunId?: number | null;
        };
        if (value.status === 'PENDING_APPROVAL')
          return !(
            operation === 'RECOMPUTE' && value.matchingRunId === parentRunId
          );
        return value.status === 'PROPOSED' || value.status === 'ACCEPTED';
      })
    );
  }

  private remainingCapacity(job: { values: Record<string, unknown> }) {
    const value = job.values.remainingCapacity;
    return typeof value === 'number' ? value : Number(value ?? 0);
  }

  private async buildRequest(
    runId: number,
    recruitmentId: number,
    seniorIds: number[],
    jobIds: number[],
    operation: 'CHECK' | 'OPTIMIZE' | 'RECOMPUTE',
    parentRunId: number | null,
  ): Promise<MatchingRequest> {
    const [
      seniors,
      jobs,
      answers,
      experiences,
      requirements,
      assignments,
      activeAssignments,
      interests,
      regions,
    ] = await Promise.all([
      this.db
        .select({
          id: seniorProfile.id,
          address: seniorProfile.address,
          programType: seniorProfile.programType,
          applicationStatus: seniorProfile.applicationStatus,
          seniorSelection: seniorProfile.seniorSelection,
          regionAny: seniorProfile.regionAny,
        })
        .from(seniorProfile)
        .where(inArray(seniorProfile.id, seniorIds)),
      this.db
        .select({
          id: job.id,
          title: job.title,
          description: job.description,
          address: job.address,
          programType: job.programType,
          status: job.status,
          capacity: job.capacity,
          occupiedCount: job.occupiedCount,
          regionId: job.regionId,
          workDays: job.workDays,
          workStartTime: job.workStartTime,
          workEndTime: job.workEndTime,
        })
        .from(job)
        .where(inArray(job.id, jobIds)),
      this.db
        .select({
          seniorId: seniorProfileAnswer.seniorProfileId,
          code: profileItem.code,
          level: seniorProfileAnswer.level,
        })
        .from(seniorProfileAnswer)
        .innerJoin(
          profileItem,
          eq(profileItem.id, seniorProfileAnswer.profileItemId),
        )
        .where(inArray(seniorProfileAnswer.seniorProfileId, seniorIds)),
      this.db
        .select({
          seniorId: seniorExperience.seniorProfileId,
          id: seniorExperience.id,
          title: seniorExperience.title,
          description: seniorExperience.description,
          skills: seniorExperience.skills,
        })
        .from(seniorExperience)
        .where(inArray(seniorExperience.seniorProfileId, seniorIds)),
      this.db
        .select({
          jobId: jobRequirementItem.jobId,
          code: profileItem.code,
          compareRule: profileItem.compareRule,
          requirementLevel: jobRequirementItem.requirementLevel,
          requiredLevel: jobRequirementItem.requiredLevel,
        })
        .from(jobRequirementItem)
        .innerJoin(
          profileItem,
          eq(profileItem.id, jobRequirementItem.profileItemId),
        )
        .where(inArray(jobRequirementItem.jobId, jobIds)),
      this.db
        .select({
          seniorId: jobAssignment.seniorProfileId,
          jobId: jobAssignment.jobId,
          status: jobAssignment.status,
          matchingRunId: matchingResult.matchingRunId,
        })
        .from(jobAssignment)
        .leftJoin(
          matchingResult,
          eq(matchingResult.id, jobAssignment.matchingResultId),
        )
        .where(inArray(jobAssignment.seniorProfileId, seniorIds)),
      this.db
        .select({
          jobId: jobAssignment.jobId,
          status: jobAssignment.status,
          matchingRunId: matchingResult.matchingRunId,
        })
        .from(jobAssignment)
        .leftJoin(
          matchingResult,
          eq(matchingResult.id, jobAssignment.matchingResultId),
        )
        .where(inArray(jobAssignment.jobId, jobIds)),
      this.db
        .select({
          seniorId: jobInterest.seniorProfileId,
          jobId: jobInterest.jobId,
        })
        .from(jobInterest)
        .where(inArray(jobInterest.seniorProfileId, seniorIds)),
      this.db
        .select({
          seniorId: seniorRegion.seniorProfileId,
          regionId: seniorRegion.regionId,
        })
        .from(seniorRegion)
        .where(inArray(seniorRegion.seniorProfileId, seniorIds)),
    ]);
    const answerMap = new Map<number, Record<string, unknown>>();
    for (const row of answers)
      answerMap.set(row.seniorId, {
        ...(answerMap.get(row.seniorId) ?? {}),
        [row.code]: this.answerValue(row.code, row.level),
      });
    for (const answersForSenior of answerMap.values())
      normalizeScheduleAnswers(answersForSenior);
    const experienceMap = new Map<number, unknown[]>();
    for (const row of experiences)
      experienceMap.set(row.seniorId, [
        ...(experienceMap.get(row.seniorId) ?? []),
        row,
      ]);
    const requirementMap = new Map<number, unknown[]>();
    for (const row of requirements)
      requirementMap.set(row.jobId, [
        ...(requirementMap.get(row.jobId) ?? []),
        {
          code: row.code,
          compareRule: row.compareRule,
          level: row.requirementLevel,
          requiredValue: row.requiredLevel,
        },
      ]);
    const assignmentMap = new Map<number, unknown[]>();
    const activeJobAssignmentCount = new Map<number, number>();
    const interestMap = new Map<number, number[]>();
    const regionMap = new Map<number, number[]>();
    for (const row of assignments) {
      const canRecompute =
        operation === 'RECOMPUTE' &&
        row.status === 'PENDING_APPROVAL' &&
        row.matchingRunId === parentRunId;
      if (canRecompute) continue;
      assignmentMap.set(row.seniorId, [
        ...(assignmentMap.get(row.seniorId) ?? []),
        {
          jobId: row.jobId,
          status: row.status,
          matchingRunId: row.matchingRunId,
        },
      ]);
    }
    for (const row of activeAssignments) {
      const canRecompute =
        operation === 'RECOMPUTE' &&
        row.status === 'PENDING_APPROVAL' &&
        row.matchingRunId === parentRunId;
      if (canRecompute) continue;
      if (
        row.status === 'PENDING_APPROVAL' ||
        row.status === 'PROPOSED' ||
        row.status === 'ACCEPTED'
      )
        activeJobAssignmentCount.set(
          row.jobId,
          (activeJobAssignmentCount.get(row.jobId) ?? 0) + 1,
        );
    }
    for (const row of interests)
      interestMap.set(row.seniorId, [
        ...(interestMap.get(row.seniorId) ?? []),
        row.jobId,
      ]);
    for (const row of regions)
      regionMap.set(row.seniorId, [
        ...(regionMap.get(row.seniorId) ?? []),
        row.regionId,
      ]);

    const jobValues = new Map<number, Record<string, unknown>>();
    for (const row of jobs)
      jobValues.set(row.id, {
        ...row,
        id: row.id,
        remainingCapacity: Math.max(
          0,
          row.capacity -
            row.occupiedCount -
            (activeJobAssignmentCount.get(row.id) ?? 0),
        ),
        requirements: requirementMap.get(row.id) ?? [],
      });
    const seniorValues = new Map<number, Record<string, unknown>>();
    for (const row of seniors) {
      const commuteByJobId: Record<string, unknown> = {};
      const answersForSenior = answerMap.get(row.id) ?? {};
      const commuteConstraint = answersForSenior.COMMUTE_CONSTRAINT === true;
      const commuteModes = this.commuteModes(answersForSenior);
      for (let index = 0; index < jobs.length; index += 10) {
        const batch = jobs.slice(index, index + 10);
        await Promise.all(
          batch.map(async (target) => {
            if (
              commuteConstraint ||
              (!commuteModes.includes('TRANSIT') &&
                !commuteModes.includes('WALK') &&
                !commuteModes.includes('CAR')) ||
              !row.address ||
              !target.address ||
              !target.workStartTime ||
              !target.workDays?.length
            )
              return;
            try {
              const estimates = await Promise.allSettled(
                commuteModes
                  .filter(
                    (mode) =>
                      mode === 'TRANSIT' || mode === 'WALK' || mode === 'CAR',
                  )
                  .map(async (routeMode) => {
                    const estimate = await this.commute.estimate({
                      originAddress: row.address as string,
                      destinationAddress: target.address as string,
                      departureTime: target.workStartTime as string,
                      workDays: target.workDays as string[],
                      routeMode: routeMode as 'TRANSIT' | 'WALK' | 'CAR',
                    });
                    return { routeMode, estimate };
                  }),
              );
              const best = estimates
                .flatMap((result) =>
                  result.status === 'fulfilled' ? [result.value] : [],
                )
                .filter(({ estimate }) => estimate.durationMinutes !== null)
                .sort(
                  (left, right) =>
                    (left.estimate.durationMinutes ?? Number.MAX_SAFE_INTEGER) -
                    (right.estimate.durationMinutes ?? Number.MAX_SAFE_INTEGER),
                )[0];
              const routeOptions = estimates
                .flatMap((result) =>
                  result.status === 'fulfilled' ? [result.value] : [],
                )
                .filter(({ estimate }) => estimate.durationMinutes !== null)
                .map(({ routeMode, estimate }) => ({
                  routeMode,
                  durationMinutes: estimate.durationMinutes,
                  totalWalkMinutes: estimate.totalWalkMinutes,
                  longestWalkMinutes: estimate.longestWalkMinutes,
                  transfers: estimate.transfers,
                  stairs: estimate.stairs,
                  slope: estimate.slope,
                  commuteEstimateId: estimate.id,
                }));
              if (best)
                commuteByJobId[String(target.id)] = {
                  durationMinutes: best.estimate.durationMinutes,
                  totalWalkMinutes: best.estimate.totalWalkMinutes,
                  longestWalkMinutes: best.estimate.longestWalkMinutes,
                  transfers: best.estimate.transfers,
                  stairs: best.estimate.stairs,
                  slope: best.estimate.slope,
                  commuteEstimateId: best.estimate.id,
                  routeMode: best.routeMode,
                  routes: routeOptions,
                };
            } catch {
              // Missing provider configuration, geocoding failure, or a route error
              // is represented as missing commute data and becomes REVIEW.
            }
          }),
        );
      }
      seniorValues.set(row.id, {
        ...row,
        answers: answersForSenior,
        experiences: experienceMap.get(row.id) ?? [],
        assignments: assignmentMap.get(row.id) ?? [],
        interestedJobIds: interestMap.get(row.id) ?? [],
        regionIds: regionMap.get(row.id) ?? [],
        regionAny: row.regionAny,
        commuteByJobId,
        commuteModes,
      });
    }
    return {
      runId,
      recruitmentId,
      seniors: seniorIds.map((id) => ({
        id,
        values: seniorValues.get(id) ?? {},
      })),
      jobs: jobIds.map((id) => ({ id, values: jobValues.get(id) ?? {} })),
    };
  }

  private answerValue(code: string, level: number): number | boolean {
    if (code === 'COMMUTE_MAX_TIME')
      return (
        ({ 1: 15, 2: 30, 3: 60 } as Record<number, number>)[level] ?? level
      );
    if (code === 'COMMUTE_CONSTRAINT') return level === 1;
    if (code === 'COMMUTE_WALK') return level === 1;
    if (code === 'COMMUTE_TRANSIT') return level === 1;
    if (code === 'COMMUTE_CAR') return level === 1;
    if (code === 'WALK_DURATION')
      return (
        ({ 1: 10, 2: 30, 3: 999 } as Record<number, number>)[level] ?? level
      );
    return level;
  }

  private commuteModes(answers: Record<string, unknown>) {
    const modes: string[] = [];
    if (answers.COMMUTE_WALK === true) modes.push('WALK');
    if (answers.COMMUTE_TRANSIT === true) modes.push('TRANSIT');
    if (answers.COMMUTE_CAR === true) modes.push('CAR');
    return modes;
  }

  private async parentExclusions(runId: number) {
    const inherited = new Map<string, InheritedExclusion>();
    const visited = new Set<number>();
    let current: number | null = runId;
    while (current !== null && !visited.has(current)) {
      visited.add(current);
      const rows = await this.db
        .select({
          seniorId: matchingCandidate.seniorProfileId,
          jobId: matchingCandidate.jobId,
          exclusionReason: matchingRunCandidate.exclusionReason,
          exclusionNote: matchingRunCandidate.exclusionNote,
        })
        .from(matchingRunCandidate)
        .innerJoin(
          matchingCandidate,
          eq(matchingCandidate.id, matchingRunCandidate.matchingCandidateId),
        )
        .where(
          and(
            eq(matchingRunCandidate.matchingRunId, current),
            eq(matchingRunCandidate.isExcluded, true),
          ),
        );
      for (const row of rows)
        inherited.set(
          `${row.seniorId}:${row.jobId}`,
          row as InheritedExclusion,
        );
      const [parent] = await this.db
        .select({ parentRunId: matchingRun.parentRunId })
        .from(matchingRun)
        .where(eq(matchingRun.id, current));
      current = parent?.parentRunId ?? null;
    }
    return [...inherited.values()];
  }

  private candidates(payload: unknown): CandidatePayload[] {
    if (
      !payload ||
      typeof payload !== 'object' ||
      !Array.isArray((payload as { candidates?: unknown }).candidates)
    )
      throw new ServiceUnavailableException(
        'Invalid recommendation candidate response',
      );
    return (payload as { candidates: CandidatePayload[] }).candidates;
  }

  private results(payload: unknown): ResultPayload[] {
    if (
      !payload ||
      typeof payload !== 'object' ||
      !Array.isArray((payload as { results?: unknown }).results)
    )
      throw new ServiceUnavailableException(
        'Invalid recommendation result response',
      );
    return (payload as { results: ResultPayload[] }).results;
  }

  private async persistCandidates(
    runId: number,
    request: MatchingRequest,
    candidates: CandidatePayload[],
    exclusionMetadata: Map<string, InheritedExclusion> = new Map(),
  ) {
    await this.db.transaction(async (tx) => {
      for (const candidate of candidates) {
        const senior = request.seniors.find(
          (item) => item.id === candidate.seniorId,
        );
        const job = request.jobs.find((item) => item.id === candidate.jobId);
        if (!senior || !job)
          throw new ServiceUnavailableException(
            'Recommendation candidate is outside the current run',
          );
        const score =
          (
            candidate.detail.score as
              { breakdown?: Record<string, number> } | undefined
          )?.breakdown ?? {};
        const skillEvidence = (
          candidate.detail.score as
            | { evidence?: { skill?: { method?: string; model?: string } } }
            | undefined
        )?.evidence?.skill;
        const embeddingModelVersion =
          skillEvidence?.method === 'EMBEDDING'
            ? `${skillEvidence.model ?? process.env.OPENAI_EMBEDDING_MODEL ?? 'text-embedding-3-small'}-v1`
            : 'token-overlap-v1';
        const inputHash = this.hash({
          senior: senior?.values ?? {},
          job: job?.values ?? {},
        });
        const [cached] = await tx
          .select({ id: matchingCandidate.id })
          .from(matchingCandidate)
          .where(
            and(
              eq(matchingCandidate.seniorProfileId, candidate.seniorId),
              eq(matchingCandidate.jobId, candidate.jobId),
              eq(matchingCandidate.policyVersion, 'mvp-v1'),
              eq(
                matchingCandidate.embeddingModelVersion,
                embeddingModelVersion,
              ),
              eq(matchingCandidate.inputHash, inputHash),
            ),
          )
          .limit(1);
        const commuteEstimateId = (
          senior?.values.commuteByJobId as
            Record<string, { commuteEstimateId?: number }> | undefined
        )?.[String(candidate.jobId)]?.commuteEstimateId;
        const inherited = exclusionMetadata.get(
          `${candidate.seniorId}:${candidate.jobId}`,
        );
        const exclusionReason = candidate.isExcluded
          ? (inherited?.exclusionReason ?? candidate.exclusionReason ?? 'OTHER')
          : null;
        const candidateId =
          cached?.id ??
          (
            await tx
              .insert(matchingCandidate)
              .values({
                seniorProfileId: candidate.seniorId,
                jobId: candidate.jobId,
                commuteEstimateId: commuteEstimateId ?? null,
                feasibility: candidate.feasibility,
                commuteScore: score.commute ?? null,
                skillScore: score.skill ?? null,
                preferenceScore: score.preference ?? null,
                environmentScore: score.environment ?? null,
                fitScore: candidate.fitScore,
                detail: candidate.detail,
                policyVersion: 'mvp-v1',
                embeddingModelVersion,
                inputHash,
                evaluatedAt: new Date(),
              })
              .$returningId()
          )[0].id;
        await tx.insert(matchingRunCandidate).values({
          matchingRunId: runId,
          matchingCandidateId: candidateId,
          isExcluded: candidate.isExcluded,
          exclusionReason: exclusionReason as any,
          exclusionNote:
            candidate.isExcluded && exclusionReason === 'OTHER'
              ? (inherited?.exclusionNote ??
                candidate.exclusionNote ??
                '이전 실행에서 제외된 조합')
              : null,
        });
      }
    });
  }

  private async persistResults(
    runId: number,
    request: MatchingRequest,
    results: ResultPayload[],
  ) {
    const seniorIds = new Set(request.seniors.map((senior) => senior.id));
    if (results.some((result) => !seniorIds.has(result.seniorId)))
      throw new ServiceUnavailableException(
        'Recommendation result is outside the current run',
      );
    const candidateRows = await this.db
      .select({
        id: matchingCandidate.id,
        seniorId: matchingCandidate.seniorProfileId,
        jobId: matchingCandidate.jobId,
      })
      .from(matchingRunCandidate)
      .innerJoin(
        matchingCandidate,
        eq(matchingCandidate.id, matchingRunCandidate.matchingCandidateId),
      )
      .where(
        and(
          eq(matchingRunCandidate.matchingRunId, runId),
          inArray(
            matchingCandidate.seniorProfileId,
            results.map((item) => item.seniorId),
          ),
        ),
      );
    const candidateMap = new Map(
      candidateRows.map((row) => [`${row.seniorId}:${row.jobId}`, row.id]),
    );
    await this.db.transaction(async (tx) => {
      await tx.insert(matchingResult).values(
        results.map((result) => {
          const matchingCandidateId =
            result.jobId === null
              ? null
              : candidateMap.get(`${result.seniorId}:${result.jobId}`);
          if (result.outcome === 'ASSIGNED' && !matchingCandidateId)
            throw new ServiceUnavailableException(
              'Assigned result has no candidate in the current run',
            );
          return {
            matchingRunId: runId,
            matchingCandidateId: matchingCandidateId ?? null,
            seniorProfileId: result.seniorId,
            jobId: result.jobId,
            outcome: result.outcome,
            score: result.fitScore,
            detail: result.detail,
          };
        }),
      );
    });
  }

  private hash(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }
}
