-- Reviewed: secondary indexes are created before foreign keys so MySQL uses
-- them for the FKs instead of creating temporary implicit FK indexes.
CREATE TABLE `business_inquiry` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`business_profile_id` bigint NOT NULL,
	`senior_profile_id` bigint,
	`organization_id` bigint,
	`contact_name` varchar(50) NOT NULL,
	`contact_phone` varchar(20) NOT NULL,
	`contact_email` varchar(100),
	`support_requested` boolean NOT NULL DEFAULT false,
	`content` text NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'RECEIVED',
	`read_at` datetime,
	`read_by` bigint,
	`memo` text,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `business_inquiry_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_business_inquiry_status` CHECK(status IN ('RECEIVED','IN_PROGRESS','COMPLETED','CLOSED'))
);
--> statement-breakpoint
CREATE TABLE `business_profile` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`member_id` bigint NOT NULL,
	`company_name` varchar(100) NOT NULL,
	`business_number` varchar(20),
	`email` varchar(100),
	`approval_status` varchar(20) NOT NULL DEFAULT 'PENDING',
	`approved_at` datetime,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `business_profile_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_business_profile_member` UNIQUE(`member_id`),
	CONSTRAINT `ck_business_profile_approval` CHECK(approval_status IN ('PENDING','APPROVED','REJECTED'))
);
--> statement-breakpoint
CREATE TABLE `job` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organization_id` bigint NOT NULL,
	`title` varchar(100) NOT NULL,
	`job_category` varchar(50),
	`program_type` varchar(20) NOT NULL,
	`description` text,
	`region_id` bigint NOT NULL,
	`postal_code` varchar(10),
	`address` varchar(200),
	`address_detail` varchar(100),
	`work_days` json NOT NULL,
	`time_slot` varchar(20),
	`work_start_time` time,
	`work_end_time` time,
	`monthly_hours` int,
	`schedule_note` varchar(255),
	`pay_amount` decimal,
	`pay_type` varchar(10) NOT NULL DEFAULT 'MONTHLY',
	`pay_note` varchar(100),
	`support_note` varchar(500),
	`qualification_note` varchar(500),
	`capacity` int NOT NULL,
	`occupied_count` int NOT NULL DEFAULT 0,
	`status` varchar(20) NOT NULL DEFAULT 'OPEN',
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `job_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_job_program_type` CHECK(program_type IN ('PUBLIC_SERVICE','COMPETENCY','COMMUNITY')),
	CONSTRAINT `ck_job_status` CHECK(status IN ('DRAFT','OPEN','CLOSED')),
	CONSTRAINT `ck_job_time_slot` CHECK(time_slot IN ('MORNING','AFTERNOON','EVENING')),
	CONSTRAINT `ck_job_capacity` CHECK(capacity >= 0 AND occupied_count >= 0 AND occupied_count <= capacity)
);
--> statement-breakpoint
CREATE TABLE `job_assignment` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`job_id` bigint NOT NULL,
	`matching_result_id` bigint,
	`status` varchar(20) NOT NULL DEFAULT 'PROPOSED',
	`proposed_by` bigint,
	`proposed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`responded_at` datetime,
	`reject_reason` varchar(255),
	`proposal_note` varchar(500),
	`job_snapshot` json,
	`active_senior_id` bigint GENERATED ALWAYS AS (CASE WHEN status IN ('PROPOSED','ACCEPTED') THEN senior_profile_id END) VIRTUAL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `job_assignment_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_job_assignment_active_senior` UNIQUE(`active_senior_id`),
	CONSTRAINT `ck_job_assignment_status` CHECK(status IN ('PROPOSED','ACCEPTED','REJECTED','CANCELED'))
);
--> statement-breakpoint
CREATE TABLE `job_interest` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`job_id` bigint NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `job_interest_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_job_interest` UNIQUE(`senior_profile_id`,`job_id`)
);
--> statement-breakpoint
CREATE TABLE `job_requirement_item` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`job_id` bigint NOT NULL,
	`profile_item_id` bigint NOT NULL,
	`requirement_level` varchar(20) NOT NULL,
	`required_level` tinyint NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `job_requirement_item_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_job_requirement_item` UNIQUE(`job_id`,`profile_item_id`),
	CONSTRAINT `ck_job_requirement_item_requirement` CHECK(requirement_level IN ('REQUIRED','PREFERRED')),
	CONSTRAINT `ck_job_requirement_item_level` CHECK(required_level >= 0)
);
--> statement-breakpoint
CREATE TABLE `matching_result` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`matching_run_id` bigint NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`job_id` bigint,
	`score` decimal(5,2),
	`detail` json,
	`is_adjusted` boolean NOT NULL DEFAULT false,
	`adjust_note` varchar(500),
	`is_reviewed` boolean NOT NULL DEFAULT false,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `matching_result_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_matching_result` UNIQUE(`matching_run_id`,`senior_profile_id`)
);
--> statement-breakpoint
CREATE TABLE `matching_run` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organization_id` bigint NOT NULL,
	`org_staff_id` bigint,
	`status` varchar(20) NOT NULL DEFAULT 'RUNNING',
	`senior_count` int NOT NULL DEFAULT 0,
	`job_count` int NOT NULL DEFAULT 0,
	`completed_at` datetime,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `matching_run_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_matching_run_status` CHECK(status IN ('RUNNING','COMPLETED','FAILED'))
);
--> statement-breakpoint
CREATE TABLE `member` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`phone` varchar(20) NOT NULL,
	`name` varchar(50),
	`role` varchar(20) NOT NULL,
	`terms_agreed_at` datetime NOT NULL,
	`privacy_agreed_at` datetime NOT NULL,
	`marketing_agreed_at` datetime,
	`last_login_at` datetime,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `member_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_member_phone` UNIQUE(`phone`),
	CONSTRAINT `ck_member_role` CHECK(role IN ('SENIOR','ORG_STAFF','BUSINESS'))
);
--> statement-breakpoint
CREATE TABLE `org_staff` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`member_id` bigint NOT NULL,
	`organization_id` bigint NOT NULL,
	`email` varchar(100),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `org_staff_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_org_staff_member` UNIQUE(`member_id`)
);
--> statement-breakpoint
CREATE TABLE `organization` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`name` varchar(100) NOT NULL,
	`phone` varchar(20),
	`postal_code` varchar(10),
	`address` varchar(200),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `organization_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_organization_name` UNIQUE(`name`)
);
--> statement-breakpoint
CREATE TABLE `phone_verification` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`phone` varchar(20) NOT NULL,
	`code_hash` varchar(100) NOT NULL,
	`expires_at` datetime NOT NULL,
	`resend_available_at` datetime NOT NULL,
	`attempt_count` int NOT NULL DEFAULT 0,
	`verified_at` datetime,
	`request_ip` varchar(45),
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `phone_verification_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `profile_field` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`code` varchar(40) NOT NULL,
	`name` varchar(50) NOT NULL,
	`category` varchar(40) NOT NULL,
	`match_no` tinyint,
	`is_required` boolean NOT NULL DEFAULT false,
	`is_initial` boolean NOT NULL DEFAULT false,
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `profile_field_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_profile_field_code` UNIQUE(`code`),
	CONSTRAINT `uk_profile_field_match_no` UNIQUE(`match_no`)
);
--> statement-breakpoint
CREATE TABLE `profile_item` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`profile_field_id` bigint NOT NULL,
	`code` varchar(40) NOT NULL,
	`label` varchar(100) NOT NULL,
	`question_code` varchar(40) NOT NULL,
	`response_type` varchar(20) NOT NULL,
	`compare_rule` varchar(20) NOT NULL DEFAULT 'NONE',
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `profile_item_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_profile_item_code` UNIQUE(`code`),
	CONSTRAINT `ck_profile_item_response` CHECK(response_type IN ('YES_NO','SCALE_3','SINGLE_CHOICE','MULTI_CHOICE')),
	CONSTRAINT `ck_profile_item_compare` CHECK(compare_rule IN ('GTE','EQ','CONFLICT','CUSTOM','NONE'))
);
--> statement-breakpoint
CREATE TABLE `profile_item_option` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`profile_item_id` bigint NOT NULL,
	`level` tinyint NOT NULL,
	`label` varchar(100) NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `profile_item_option_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_profile_item_option` UNIQUE(`profile_item_id`,`level`)
);
--> statement-breakpoint
CREATE TABLE `region` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`sido` varchar(20) NOT NULL,
	`sigungu` varchar(20) NOT NULL,
	`dong` varchar(30) NOT NULL DEFAULT '',
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `region_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_region` UNIQUE(`sido`,`sigungu`,`dong`)
);
--> statement-breakpoint
CREATE TABLE `senior_experience` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`experience_type` varchar(20) NOT NULL,
	`title` varchar(100) NOT NULL,
	`organization_name` varchar(100),
	`period_range` varchar(20),
	`acquired_year` smallint,
	`period_note` varchar(100),
	`description` text,
	`skills` varchar(500),
	`category_item_id` bigint,
	`file_url` varchar(500),
	`source` varchar(20) NOT NULL DEFAULT 'SELF',
	`interview_id` bigint,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `senior_experience_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_senior_experience_type` CHECK(experience_type IN ('CAREER','LIFE','EDUCATION','LICENSE'))
);
--> statement-breakpoint
CREATE TABLE `senior_import_batch` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organization_id` bigint NOT NULL,
	`org_staff_id` bigint,
	`file_name` varchar(255) NOT NULL,
	`total_count` int NOT NULL DEFAULT 0,
	`inserted_count` int NOT NULL DEFAULT 0,
	`updated_count` int NOT NULL DEFAULT 0,
	`fail_count` int NOT NULL DEFAULT 0,
	`error_detail` json,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `senior_import_batch_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `senior_interview` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`question_code` varchar(40),
	`input_mode` varchar(10) NOT NULL DEFAULT 'TEXT',
	`raw_text` text NOT NULL,
	`extract_status` varchar(20) NOT NULL DEFAULT 'PENDING',
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `senior_interview_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_senior_interview_mode` CHECK(input_mode IN ('TEXT','VOICE')),
	CONSTRAINT `ck_senior_interview_extract` CHECK(extract_status IN ('PENDING','DONE','FAILED'))
);
--> statement-breakpoint
CREATE TABLE `senior_profile` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`member_id` bigint,
	`organization_id` bigint,
	`import_batch_id` bigint,
	`name` varchar(50) NOT NULL,
	`phone` varchar(20) NOT NULL,
	`birth_date` date,
	`postal_code` varchar(10),
	`address` varchar(200),
	`address_detail` varchar(100),
	`emergency_contact_relation` varchar(30),
	`emergency_contact_phone` varchar(20),
	`education_level` varchar(20),
	`household_type` varchar(30),
	`program_type` varchar(20),
	`has_prior_participation` boolean,
	`prior_participation_note` varchar(255),
	`application_status` varchar(20) NOT NULL DEFAULT 'NOT_APPLIED',
	`assignment_status` varchar(20) NOT NULL DEFAULT 'UNASSIGNED',
	`is_public` boolean NOT NULL DEFAULT false,
	`public_agreed_at` datetime,
	`ai_consent_at` datetime,
	`available_from` date,
	`region_any` boolean NOT NULL DEFAULT false,
	`preferred_task_note` varchar(500),
	`avoided_task_note` varchar(500),
	`eligibility_status` varchar(20) NOT NULL DEFAULT 'UNCHECKED',
	`optional_consent_at` datetime,
	`admin_consent_at` datetime,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `senior_profile_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_senior_profile_member` UNIQUE(`member_id`),
	CONSTRAINT `uk_senior_profile_phone` UNIQUE(`phone`),
	CONSTRAINT `ck_senior_profile_eligibility` CHECK(eligibility_status IN ('UNCHECKED','ELIGIBLE','INELIGIBLE')),
	CONSTRAINT `ck_senior_profile_application` CHECK(application_status IN ('NOT_APPLIED','RECEIVED','SCREENING','SELECTED','WAITLISTED','REJECTED')),
	CONSTRAINT `ck_senior_profile_assignment` CHECK(assignment_status IN ('UNASSIGNED','PENDING','CONFIRMED'))
);
--> statement-breakpoint
CREATE TABLE `senior_profile_answer` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`profile_item_id` bigint NOT NULL,
	`level` tinyint NOT NULL,
	`text_value` varchar(1000),
	`source` varchar(20) NOT NULL DEFAULT 'SELF',
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `senior_profile_answer_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_senior_profile_answer` UNIQUE(`senior_profile_id`,`profile_item_id`),
	CONSTRAINT `ck_senior_profile_answer_level` CHECK(level >= 0)
);
--> statement-breakpoint
CREATE TABLE `senior_region` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`region_id` bigint NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `senior_region_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_senior_region` UNIQUE(`senior_profile_id`,`region_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_business_inquiry_org` ON `business_inquiry` (`organization_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_business_inquiry_business` ON `business_inquiry` (`business_profile_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_business_inquiry_senior` ON `business_inquiry` (`senior_profile_id`);
--> statement-breakpoint
CREATE INDEX `idx_business_profile_approval` ON `business_profile` (`approval_status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_job_org_status` ON `job` (`organization_id`,`status`);
--> statement-breakpoint
CREATE INDEX `idx_job_status_program` ON `job` (`status`,`program_type`);
--> statement-breakpoint
CREATE INDEX `idx_job_region` ON `job` (`region_id`);
--> statement-breakpoint
CREATE INDEX `idx_job_assignment_job_status` ON `job_assignment` (`job_id`,`status`);
--> statement-breakpoint
CREATE INDEX `idx_job_assignment_senior_status` ON `job_assignment` (`senior_profile_id`,`status`);
--> statement-breakpoint
CREATE INDEX `idx_job_interest_job` ON `job_interest` (`job_id`);
--> statement-breakpoint
CREATE INDEX `idx_job_requirement_item_item` ON `job_requirement_item` (`profile_item_id`);
--> statement-breakpoint
CREATE INDEX `idx_matching_result_senior` ON `matching_result` (`senior_profile_id`);
--> statement-breakpoint
CREATE INDEX `idx_matching_result_job` ON `matching_result` (`job_id`);
--> statement-breakpoint
CREATE INDEX `idx_matching_run_org` ON `matching_run` (`organization_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_org_staff_organization` ON `org_staff` (`organization_id`);
--> statement-breakpoint
CREATE INDEX `idx_phone_verification_phone` ON `phone_verification` (`phone`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_phone_verification_ip` ON `phone_verification` (`request_ip`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_profile_item_field` ON `profile_item` (`profile_field_id`,`sort_order`);
--> statement-breakpoint
CREATE INDEX `idx_senior_experience_senior` ON `senior_experience` (`senior_profile_id`,`experience_type`);
--> statement-breakpoint
CREATE INDEX `idx_senior_experience_category` ON `senior_experience` (`category_item_id`);
--> statement-breakpoint
CREATE INDEX `idx_senior_import_batch_org` ON `senior_import_batch` (`organization_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_senior_interview_senior` ON `senior_interview` (`senior_profile_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_senior_profile_org_assignment` ON `senior_profile` (`organization_id`,`assignment_status`);
--> statement-breakpoint
CREATE INDEX `idx_senior_profile_org_application` ON `senior_profile` (`organization_id`,`application_status`);
--> statement-breakpoint
CREATE INDEX `idx_senior_profile_org_name` ON `senior_profile` (`organization_id`,`name`);
--> statement-breakpoint
CREATE INDEX `idx_senior_profile_public` ON `senior_profile` (`is_public`);
--> statement-breakpoint
CREATE INDEX `idx_senior_profile_answer_item` ON `senior_profile_answer` (`profile_item_id`,`level`);
--> statement-breakpoint
CREATE INDEX `idx_senior_region_region` ON `senior_region` (`region_id`,`senior_profile_id`);
--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD CONSTRAINT `fk_business_inquiry_business` FOREIGN KEY (`business_profile_id`) REFERENCES `business_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD CONSTRAINT `fk_business_inquiry_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD CONSTRAINT `fk_business_inquiry_org` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD CONSTRAINT `fk_business_inquiry_reader` FOREIGN KEY (`read_by`) REFERENCES `org_staff`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `business_profile` ADD CONSTRAINT `fk_business_profile_member` FOREIGN KEY (`member_id`) REFERENCES `member`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job` ADD CONSTRAINT `fk_job_organization` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job` ADD CONSTRAINT `fk_job_region` FOREIGN KEY (`region_id`) REFERENCES `region`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `fk_job_assignment_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `fk_job_assignment_job` FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `fk_job_assignment_result` FOREIGN KEY (`matching_result_id`) REFERENCES `matching_result`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `fk_job_assignment_staff` FOREIGN KEY (`proposed_by`) REFERENCES `org_staff`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_interest` ADD CONSTRAINT `fk_job_interest_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_interest` ADD CONSTRAINT `fk_job_interest_job` FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_requirement_item` ADD CONSTRAINT `fk_job_requirement_item_job` FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `job_requirement_item` ADD CONSTRAINT `fk_job_requirement_item_item` FOREIGN KEY (`profile_item_id`) REFERENCES `profile_item`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `matching_result` ADD CONSTRAINT `fk_matching_result_run` FOREIGN KEY (`matching_run_id`) REFERENCES `matching_run`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `matching_result` ADD CONSTRAINT `fk_matching_result_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `matching_result` ADD CONSTRAINT `fk_matching_result_job` FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `matching_run` ADD CONSTRAINT `fk_matching_run_org` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `matching_run` ADD CONSTRAINT `fk_matching_run_staff` FOREIGN KEY (`org_staff_id`) REFERENCES `org_staff`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `org_staff` ADD CONSTRAINT `fk_org_staff_member` FOREIGN KEY (`member_id`) REFERENCES `member`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `org_staff` ADD CONSTRAINT `fk_org_staff_organization` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `profile_item` ADD CONSTRAINT `fk_profile_item_field` FOREIGN KEY (`profile_field_id`) REFERENCES `profile_field`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `profile_item_option` ADD CONSTRAINT `fk_profile_item_option_item` FOREIGN KEY (`profile_item_id`) REFERENCES `profile_item`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_experience` ADD CONSTRAINT `fk_senior_experience_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_experience` ADD CONSTRAINT `fk_senior_experience_category` FOREIGN KEY (`category_item_id`) REFERENCES `profile_item`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_experience` ADD CONSTRAINT `fk_senior_experience_interview` FOREIGN KEY (`interview_id`) REFERENCES `senior_interview`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_import_batch` ADD CONSTRAINT `fk_senior_import_batch_org` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_import_batch` ADD CONSTRAINT `fk_senior_import_batch_staff` FOREIGN KEY (`org_staff_id`) REFERENCES `org_staff`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_interview` ADD CONSTRAINT `fk_senior_interview_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_profile` ADD CONSTRAINT `fk_senior_profile_member` FOREIGN KEY (`member_id`) REFERENCES `member`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_profile` ADD CONSTRAINT `fk_senior_profile_organization` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_profile` ADD CONSTRAINT `fk_senior_profile_import_batch` FOREIGN KEY (`import_batch_id`) REFERENCES `senior_import_batch`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_profile_answer` ADD CONSTRAINT `fk_senior_profile_answer_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_profile_answer` ADD CONSTRAINT `fk_senior_profile_answer_item` FOREIGN KEY (`profile_item_id`) REFERENCES `profile_item`(`id`) ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_region` ADD CONSTRAINT `fk_senior_region_senior` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `senior_region` ADD CONSTRAINT `fk_senior_region_region` FOREIGN KEY (`region_id`) REFERENCES `region`(`id`) ON DELETE no action ON UPDATE no action;
