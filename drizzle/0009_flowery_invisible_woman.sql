ALTER TABLE `job_assignment` MODIFY COLUMN `status` varchar(20) NOT NULL DEFAULT 'DRAFT';--> statement-breakpoint
ALTER TABLE `job_assignment` drop column `active_senior_id`;--> statement-breakpoint
ALTER TABLE `job_assignment` ADD `active_senior_id` bigint GENERATED ALWAYS AS (CASE WHEN status IN ('PENDING_APPROVAL','PROPOSED','ACCEPTED') THEN senior_profile_id END) VIRTUAL;--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `uk_job_assignment_active_senior` UNIQUE(`active_senior_id`);