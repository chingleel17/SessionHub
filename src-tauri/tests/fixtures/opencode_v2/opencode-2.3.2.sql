-- OpenCode 2.3.2 V2 fixture（由 export_fixture.py 產生，請勿手動修改）
CREATE TABLE `project` (
          `id` text PRIMARY KEY,
          `worktree` text NOT NULL,
          `vcs` text,
          `name` text,
          `icon_url` text,
          `icon_url_override` text,
          `icon_color` text,
          `time_created` integer NOT NULL,
          `time_updated` integer NOT NULL,
          `time_initialized` integer,
          `time_active` integer DEFAULT 0 NOT NULL,
          `time_archived` integer,
          `sandboxes` text NOT NULL,
          `commands` text
        );
CREATE TABLE `session_v2` (
          `id` text PRIMARY KEY,
          `project_id` text NOT NULL,
          `workspace_id` text,
          `parent_id` text,
          `fork_session_id` text,
          `fork_boundary` text,
          `slug` text NOT NULL,
          `directory` text NOT NULL,
          `path` text,
          `title` text,
          `version` text NOT NULL,
          `share_url` text,
          `summary_additions` integer,
          `summary_deletions` integer,
          `summary_files` integer,
          `summary_diffs` text,
          `metadata` text,
          `cost` real DEFAULT 0 NOT NULL,
          `tokens_input` integer DEFAULT 0 NOT NULL,
          `tokens_output` integer DEFAULT 0 NOT NULL,
          `tokens_reasoning` integer DEFAULT 0 NOT NULL,
          `tokens_cache_read` integer DEFAULT 0 NOT NULL,
          `tokens_cache_write` integer DEFAULT 0 NOT NULL,
          `revert` text,
          `permission` text,
          `agent` text,
          `model` text,
          `time_created` integer NOT NULL,
          `time_updated` integer NOT NULL,
          `time_busy` integer,
          `time_idle` integer,
          `time_viewed` integer,
          `idle_outcome` text,
          `time_compacting` integer,
          `time_archived` integer,
          `time_suspended` integer,
          `resume_attempts` integer DEFAULT 0 NOT NULL,
          CONSTRAINT `fk_session_v2_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON DELETE CASCADE
        );
CREATE INDEX `session_v2_parent_idx` ON `session_v2` (`parent_id`);
CREATE INDEX `session_v2_project_idx` ON `session_v2` (`project_id`);
CREATE INDEX `session_v2_time_suspended_idx` ON `session_v2` (`time_suspended`) WHERE "session_v2"."time_suspended" is not null;
CREATE INDEX `session_v2_workspace_idx` ON `session_v2` (`workspace_id`);
CREATE TABLE `session_message` (
          `id` text PRIMARY KEY,
          `session_id` text NOT NULL,
          `type` text NOT NULL,
          `seq` integer NOT NULL,
          `time_created` integer NOT NULL,
          `time_updated` integer NOT NULL,
          `data` text NOT NULL,
          CONSTRAINT `fk_session_message_session_id_session_v2_id_fk` FOREIGN KEY (`session_id`) REFERENCES `session_v2`(`id`) ON DELETE CASCADE
        );
CREATE UNIQUE INDEX `session_message_session_seq_idx` ON `session_message` (`session_id`,`seq`);
CREATE INDEX `session_message_session_time_created_id_idx` ON `session_message` (`session_id`,`time_created`,`id`);
CREATE INDEX `session_message_session_type_seq_idx` ON `session_message` (`session_id`,`type`,`seq`);
CREATE INDEX `session_message_time_created_idx` ON `session_message` (`time_created`);
CREATE TABLE `session_part` (
          `message_id` text NOT NULL,
          `session_id` text NOT NULL,
          `ordinal` integer NOT NULL,
          `type` text NOT NULL,
          `call_id` text,
          `time_created` integer NOT NULL,
          `time_updated` integer NOT NULL,
          `data` text NOT NULL,
          CONSTRAINT `session_part_pk` PRIMARY KEY(`message_id`, `ordinal`),
          CONSTRAINT `fk_session_part_message_id_session_message_id_fk` FOREIGN KEY (`message_id`) REFERENCES `session_message`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_session_part_session_id_session_v2_id_fk` FOREIGN KEY (`session_id`) REFERENCES `session_v2`(`id`) ON DELETE CASCADE
        );
CREATE INDEX `session_part_session_message_idx` ON `session_part` (`session_id`,`message_id`,`ordinal`);
INSERT INTO "project" (id, worktree, vcs, name, icon_url, icon_url_override, icon_color, time_created, time_updated, time_initialized, time_active, time_archived, sandboxes, commands) VALUES ('b206ced88814e87e2bf7f93dc43a16cd54c1f8e9', '__PROJECT_DIR__', NULL, NULL, NULL, NULL, NULL, 1796009981295, 1796009981295, NULL, 1796009995285, NULL, '[]', NULL);
INSERT INTO "session_v2" (id, project_id, workspace_id, parent_id, fork_session_id, fork_boundary, slug, directory, path, title, version, share_url, summary_additions, summary_deletions, summary_files, summary_diffs, metadata, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, revert, permission, agent, model, time_created, time_updated, time_busy, time_idle, time_viewed, idle_outcome, time_compacting, time_archived, time_suspended, resume_attempts) VALUES ('ses_dd5768a5bffejeV300UmLDcwg9', 'b206ced88814e87e2bf7f93dc43a16cd54c1f8e9', NULL, NULL, NULL, NULL, 'tidy-pixel', '__PROJECT_DIR__', '', 'Fixture text', '2.3.2', NULL, NULL, NULL, NULL, NULL, NULL, 0.00018, 120, 25, 5, 0, 0, NULL, NULL, NULL, NULL, 1796009981717, 1796009981881, 1796009981813, 1796009981886, NULL, 'succeeded', NULL, NULL, NULL, 0);
INSERT INTO "session_v2" (id, project_id, workspace_id, parent_id, fork_session_id, fork_boundary, slug, directory, path, title, version, share_url, summary_additions, summary_deletions, summary_files, summary_diffs, metadata, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, revert, permission, agent, model, time_created, time_updated, time_busy, time_idle, time_viewed, idle_outcome, time_compacting, time_archived, time_suspended, resume_attempts) VALUES ('ses_dd57674deffeJ8OyzCSAGXVPTJ', 'b206ced88814e87e2bf7f93dc43a16cd54c1f8e9', NULL, NULL, NULL, NULL, 'happy-planet', '__PROJECT_DIR__', '', 'Fixture tool', '2.3.2', NULL, NULL, NULL, NULL, NULL, NULL, 0.000504, 460, 22, 0, 0, 0, NULL, NULL, NULL, NULL, 1796009987280, 1796009987476, 1796009987383, 1796009987480, NULL, 'succeeded', NULL, NULL, NULL, 0);
INSERT INTO "session_v2" (id, project_id, workspace_id, parent_id, fork_session_id, fork_boundary, slug, directory, path, title, version, share_url, summary_additions, summary_deletions, summary_files, summary_diffs, metadata, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, revert, permission, agent, model, time_created, time_updated, time_busy, time_idle, time_viewed, idle_outcome, time_compacting, time_archived, time_suspended, resume_attempts) VALUES ('ses_dd57653b2ffe5sS8NSweCtw6x6', 'b206ced88814e87e2bf7f93dc43a16cd54c1f8e9', NULL, NULL, NULL, NULL, 'shiny-falcon', '__PROJECT_DIR__', '', 'Fixture archived', '2.3.2', NULL, NULL, NULL, NULL, NULL, NULL, 0.00018, 120, 25, 5, 0, 0, NULL, NULL, NULL, NULL, 1796009995806, 1796009996040, 1796009995957, 1796009996045, NULL, 'succeeded', NULL, 1796009995820, NULL, 0);
INSERT INTO "session_v2" (id, project_id, workspace_id, parent_id, fork_session_id, fork_boundary, slug, directory, path, title, version, share_url, summary_additions, summary_deletions, summary_files, summary_diffs, metadata, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, revert, permission, agent, model, time_created, time_updated, time_busy, time_idle, time_viewed, idle_outcome, time_compacting, time_archived, time_suspended, resume_attempts) VALUES ('ses_dd5762ac2ffeALpgUuWVSfCee5', 'b206ced88814e87e2bf7f93dc43a16cd54c1f8e9', NULL, NULL, NULL, NULL, 'happy-garden', '__PROJECT_DIR__', '', NULL, '2.3.2', NULL, NULL, NULL, NULL, NULL, NULL, 0.0, 0, 0, 0, 0, 0, NULL, NULL, NULL, NULL, 1796010005826, 1796010005826, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0);
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a897726001NBVzjKM6bZ9LUI', 'ses_dd5768a5bffejeV300UmLDcwg9', 'user', 5, 1796009981822, 1796009981823, '{"time":{"created":1796009981822},"text":"FIXTURE_TEXT_PROMPT hello","files":[]}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a897785001Vt6LUtOqs7mcFA', 'ses_dd5768a5bffejeV300UmLDcwg9', 'assistant', 6, 1796009981848, 1796009981881, '{"time":{"created":1796009981848,"firstToken":1796009981872,"streamed":1796009981880,"completed":1796009981881},"agent":"build","model":{"id":"probe","providerID":"smoketest"},"content":[{"type":"reasoning","text":"FIXTURE_REASONING_SECRET","native":{"reasoningField":"reasoning_content"},"time":{"created":1796009981873,"completed":1796009981877}},{"type":"text","text":"FIXTURE_TEXT_REPLY"}],"finish":"stop","rawFinish":"stop","cost":0.00018,"tokens":{"input":120,"output":25,"reasoning":5,"cache":{"read":0,"write":0}}}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a8977be001DPN68yZ3h51w5N', 'ses_dd5768a5bffejeV300UmLDcwg9', 'idle', 14, 1796009981886, 1796009981886, '{"time":{"created":1796009981886},"outcome":"succeeded"}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a898cdc001fUn6VSUpAZ7N9l', 'ses_dd57674deffeJ8OyzCSAGXVPTJ', 'user', 5, 1796009987391, 1796009987392, '{"time":{"created":1796009987391},"text":"FIXTURE_TOOL_PROMPT read the file","files":[]}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a898d46001zLpe4DlPERG31d', 'ses_dd57674deffeJ8OyzCSAGXVPTJ', 'assistant', 6, 1796009987419, 1796009987456, '{"time":{"created":1796009987419,"firstToken":1796009987440,"streamed":1796009987447,"completed":1796009987455},"agent":"build","model":{"id":"probe","providerID":"smoketest"},"content":[{"type":"tool","id":"call_fixture_read","name":"read","executed":false,"state":{"status":"completed","input":{"path":"__PROJECT_DIR__\\FIXTURE_TOOL_INPUT.txt"},"content":[{"type":"text","text":"Read file __PROJECT_DIR__\\FIXTURE_TOOL_INPUT.txt, lines 1-1\n1: FIXTURE_TOOL_OUTPUT_LINE\r"}],"metadata":{"truncated":false}},"time":{"created":1796009987442,"ran":1796009987446,"completed":1796009987453}}],"finish":"tool-calls","rawFinish":"tool_calls","cost":0.00022,"tokens":{"input":200,"output":10,"reasoning":0,"cache":{"read":0,"write":0}}}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a898d86001QFnPFvnL46a1Fk', 'ses_dd57674deffeJ8OyzCSAGXVPTJ', 'assistant', 14, 1796009987465, 1796009987477, '{"time":{"created":1796009987465,"firstToken":1796009987471,"streamed":1796009987475,"completed":1796009987476},"agent":"build","model":{"id":"probe","providerID":"smoketest"},"content":[{"type":"text","text":"FIXTURE_TOOL_REPLY"}],"finish":"stop","rawFinish":"stop","cost":0.000284,"tokens":{"input":260,"output":12,"reasoning":0,"cache":{"read":0,"write":0}}}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a898d98001rJvrwyTOipswqW', 'ses_dd57674deffeJ8OyzCSAGXVPTJ', 'idle', 20, 1796009987480, 1796009987480, '{"time":{"created":1796009987480},"outcome":"succeeded"}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a89ae42001AAAYJhzEykU0OS', 'ses_dd57653b2ffe5sS8NSweCtw6x6', 'user', 6, 1796009995967, 1796009995968, '{"time":{"created":1796009995967},"text":"FIXTURE_ARCHIVED_PROMPT","files":[]}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a89aec8001Ve6RU9Tl9PKCxo', 'ses_dd57653b2ffe5sS8NSweCtw6x6', 'assistant', 7, 1796009996000, 1796009996040, '{"time":{"created":1796009996000,"firstToken":1796009996029,"streamed":1796009996039,"completed":1796009996040},"agent":"build","model":{"id":"probe","providerID":"smoketest"},"content":[{"type":"reasoning","text":"FIXTURE_REASONING_SECRET","native":{"reasoningField":"reasoning_content"},"time":{"created":1796009996031,"completed":1796009996036}},{"type":"text","text":"FIXTURE_TEXT_REPLY"}],"finish":"stop","rawFinish":"stop","cost":0.00018,"tokens":{"input":120,"output":25,"reasoning":5,"cache":{"read":0,"write":0}}}');
INSERT INTO "session_message" (id, session_id, type, seq, time_created, time_updated, data) VALUES ('msg_22a89af0d0011uzJchcdzESgAm', 'ses_dd57653b2ffe5sS8NSweCtw6x6', 'idle', 15, 1796009996045, 1796009996045, '{"time":{"created":1796009996045},"outcome":"succeeded"}');
