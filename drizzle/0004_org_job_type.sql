ALTER TABLE `job` ADD `job_type` varchar(10);--> statement-breakpoint
ALTER TABLE `job` ADD CONSTRAINT `ck_job_type` CHECK (job_type IN ('TYPE_1','TYPE_2','TYPE_3'));