CREATE TABLE `commute_estimate` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`origin_key` varchar(128) NOT NULL,
	`destination_key` varchar(128) NOT NULL,
	`route_mode` varchar(20) NOT NULL,
	`departure_time` time NOT NULL,
	`work_days_hash` varchar(128) NOT NULL,
	`provider` varchar(50) NOT NULL,
	`provider_version` varchar(50) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'SUCCESS',
	`duration_minutes` int,
	`total_walk_minutes` int,
	`longest_walk_minutes` int,
	`transfers` int,
	`stairs` boolean,
	`slope` boolean,
	`route_detail` json,
	`calculated_at` datetime NOT NULL,
	`expires_at` datetime NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `commute_estimate_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_commute_estimate_cache` UNIQUE(`origin_key`,`destination_key`,`route_mode`,`departure_time`,`work_days_hash`,`provider`,`provider_version`),
	CONSTRAINT `ck_commute_estimate_route_mode` CHECK(route_mode IN ('TRANSIT','WALK','CAR')),
	CONSTRAINT `ck_commute_estimate_status` CHECK(status IN ('SUCCESS','FAILED'))
);
--> statement-breakpoint
CREATE TABLE `matching_candidate` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`job_id` bigint NOT NULL,
	`commute_estimate_id` bigint,
	`feasibility` varchar(20) NOT NULL,
	`commute_score` decimal(5,2),
	`skill_score` decimal(5,2),
	`preference_score` decimal(5,2),
	`environment_score` decimal(5,2),
	`fit_score` decimal(5,2),
	`detail` json,
	`policy_version` varchar(50) NOT NULL,
	`embedding_model_version` varchar(100) NOT NULL,
	`input_hash` varchar(128) NOT NULL,
	`evaluated_at` datetime NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `matching_candidate_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_matching_candidate_input` UNIQUE(`senior_profile_id`,`job_id`,`policy_version`,`embedding_model_version`,`input_hash`),
	CONSTRAINT `uk_matching_candidate_identity` UNIQUE(`id`,`senior_profile_id`,`job_id`),
	CONSTRAINT `ck_matching_candidate_feasibility` CHECK(feasibility IN ('FEASIBLE','REVIEW','INFEASIBLE'))
);
--> statement-breakpoint
CREATE TABLE `matching_run_candidate` (
	`matching_run_id` bigint NOT NULL,
	`matching_candidate_id` bigint NOT NULL,
	`candidate_rank` int,
	`is_excluded` boolean NOT NULL DEFAULT false,
	`exclusion_reason` varchar(30),
	`exclusion_note` varchar(500),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `uk_matching_run_candidate` UNIQUE(`matching_run_id`,`matching_candidate_id`),
	CONSTRAINT `ck_matching_run_candidate_exclusion` CHECK((
        (is_excluded = 0 AND exclusion_reason IS NULL AND exclusion_note IS NULL)
        OR
        (is_excluded = 1 AND exclusion_reason IS NOT NULL AND (
          (exclusion_reason = 'OTHER' AND exclusion_note IS NOT NULL AND CHAR_LENGTH(TRIM(exclusion_note)) > 0)
          OR (exclusion_reason <> 'OTHER' AND exclusion_note IS NULL)
        ))
      )),
	CONSTRAINT `ck_matching_run_candidate_exclusion_reason` CHECK(exclusion_reason IN ('WORK_CONTENT','COMMUTE','SCHEDULE','PERFORMANCE','NO_LONGER_WILLING','OTHER'))
);
--> statement-breakpoint
CREATE TABLE `matching_run_job` (
	`matching_run_id` bigint NOT NULL,
	`job_id` bigint NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `uk_matching_run_job` UNIQUE(`matching_run_id`,`job_id`)
);
--> statement-breakpoint
CREATE TABLE `matching_run_senior` (
	`matching_run_id` bigint NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `uk_matching_run_senior` UNIQUE(`matching_run_id`,`senior_profile_id`)
);
--> statement-breakpoint
CREATE TABLE `recruitment` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organization_id` bigint NOT NULL,
	`code` varchar(50) NOT NULL,
	`name` varchar(100) NOT NULL,
	`program_type` varchar(30) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'OPEN',
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recruitment_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_recruitment_organization_code` UNIQUE(`organization_id`,`code`),
	CONSTRAINT `ck_recruitment_program_type` CHECK(program_type IN ('PUBLIC_SERVICE','COMPETENCY','COMMUNITY')),
	CONSTRAINT `ck_recruitment_status` CHECK(status IN ('OPEN','CLOSED'))
);
--> statement-breakpoint
ALTER TABLE `matching_result` ADD `matching_candidate_id` bigint;--> statement-breakpoint
ALTER TABLE `matching_result` ADD `outcome` varchar(20) NOT NULL;--> statement-breakpoint
ALTER TABLE `matching_run` ADD `recruitment_id` bigint NOT NULL;--> statement-breakpoint
ALTER TABLE `matching_run` ADD `operation` varchar(20) NOT NULL;--> statement-breakpoint
ALTER TABLE `matching_run` ADD `parent_run_id` bigint;--> statement-breakpoint
ALTER TABLE `matching_run` ADD CONSTRAINT `uk_matching_run_organization_recruitment_id` UNIQUE(`organization_id`,`recruitment_id`,`id`);--> statement-breakpoint
ALTER TABLE `matching_candidate` ADD CONSTRAINT `fk_matching_candidate_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_candidate` ADD CONSTRAINT `fk_matching_candidate_job` FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_candidate` ADD CONSTRAINT `fk_matching_candidate_commute` FOREIGN KEY (`commute_estimate_id`) REFERENCES `commute_estimate`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run_candidate` ADD CONSTRAINT `fk_matching_run_candidate_run` FOREIGN KEY (`matching_run_id`) REFERENCES `matching_run`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run_candidate` ADD CONSTRAINT `fk_matching_run_candidate_candidate` FOREIGN KEY (`matching_candidate_id`) REFERENCES `matching_candidate`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run_job` ADD CONSTRAINT `fk_matching_run_job_run` FOREIGN KEY (`matching_run_id`) REFERENCES `matching_run`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run_job` ADD CONSTRAINT `fk_matching_run_job_job` FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run_senior` ADD CONSTRAINT `fk_matching_run_senior_run` FOREIGN KEY (`matching_run_id`) REFERENCES `matching_run`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run_senior` ADD CONSTRAINT `fk_matching_run_senior_profile` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recruitment` ADD CONSTRAINT `fk_recruitment_organization` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_commute_estimate_expiry` ON `commute_estimate` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_matching_candidate_senior` ON `matching_candidate` (`senior_profile_id`);--> statement-breakpoint
CREATE INDEX `idx_matching_candidate_job` ON `matching_candidate` (`job_id`);--> statement-breakpoint
CREATE INDEX `idx_matching_run_candidate_excluded` ON `matching_run_candidate` (`matching_run_id`,`is_excluded`);--> statement-breakpoint
CREATE INDEX `idx_recruitment_organization_status` ON `recruitment` (`organization_id`,`status`);--> statement-breakpoint
ALTER TABLE `matching_result` ADD CONSTRAINT `ck_matching_result_outcome_job` CHECK ((
      (outcome = 'ASSIGNED' AND job_id IS NOT NULL)
      OR (outcome = 'UNASSIGNED' AND job_id IS NULL AND matching_candidate_id IS NULL)
    ));--> statement-breakpoint
ALTER TABLE `matching_result` ADD CONSTRAINT `ck_matching_result_outcome` CHECK (outcome IN ('ASSIGNED','UNASSIGNED'));--> statement-breakpoint
ALTER TABLE `matching_run` ADD CONSTRAINT `ck_matching_run_operation` CHECK (operation IN ('CHECK','OPTIMIZE','RECOMPUTE'));--> statement-breakpoint
ALTER TABLE `matching_result` ADD CONSTRAINT `fk_matching_result_candidate` FOREIGN KEY (`matching_candidate_id`,`senior_profile_id`,`job_id`) REFERENCES `matching_candidate`(`id`,`senior_profile_id`,`job_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run` ADD CONSTRAINT `fk_matching_run_recruitment` FOREIGN KEY (`recruitment_id`) REFERENCES `recruitment`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `matching_run` ADD CONSTRAINT `fk_matching_run_parent` FOREIGN KEY (`organization_id`,`recruitment_id`,`parent_run_id`) REFERENCES `matching_run`(`organization_id`,`recruitment_id`,`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_matching_run_recruitment` ON `matching_run` (`recruitment_id`,`created_at`);