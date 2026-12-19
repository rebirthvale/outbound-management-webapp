-- =====================================================================
-- activity_log_db : owned by the Activity Log Service only (append-only)
-- WARNING : re-running this file drops and re-creates the table below.
-- =====================================================================
CREATE DATABASE IF NOT EXISTS activity_log_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE activity_log_db;

DROP TABLE IF EXISTS activity_logs;
CREATE TABLE activity_logs (
  log_id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id        INT UNSIGNED NOT NULL,
  username       VARCHAR(50)  NULL,
  action         VARCHAR(60)  NOT NULL,
  entity_type    VARCHAR(60)  NOT NULL,
  entity_id      VARCHAR(60)  NULL,
  correlation_id VARCHAR(64)  NULL,
  details        TEXT         NULL,                 -- JSON document
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user (user_id),
  INDEX idx_action (action)
) ENGINE=InnoDB;

INSERT INTO activity_logs (user_id, username, action, entity_type, entity_id, correlation_id, details, created_at) VALUES
  (1, 'staff',      'OutboundRolledBack',       'OutboundTransaction', '5', 'a0000000-0000-4000-8000-000000000005', '{"transactionNo":"OUT-2026-00005"}', '2026-12-07 04:00:00'),
  (4, 'superadmin', 'OutboundCreated',          'OutboundTransaction', '4', 'a0000000-0000-4000-8000-000000000004', '{"transactionNo":"OUT-2026-00004"}', '2026-12-09 08:20:00'),
  (2, 'supervisor', 'OutboundConfirmed',        'OutboundTransaction', '4', 'b0000000-0000-4000-8000-000000000004', '{"transactionNo":"OUT-2026-00004","verifiedQuantity":15}', '2026-12-10 07:30:00'),
  (1, 'staff',      'OutboundCreated',          'OutboundTransaction', '3', 'a0000000-0000-4000-8000-000000000003', '{"transactionNo":"OUT-2026-00003"}', '2026-12-13 01:05:00'),
  (2, 'supervisor', 'OutboundFlaggedForReview', 'OutboundTransaction', '3', 'b0000000-0000-4000-8000-000000000003', '{"transactionNo":"OUT-2026-00003","verifiedQuantity":45}', '2026-12-13 06:45:00'),
  (1, 'staff',      'OutboundCreated',          'OutboundTransaction', '1', 'a0000000-0000-4000-8000-000000000001', '{"transactionNo":"OUT-2026-00001"}', '2026-12-14 02:15:00'),
  (1, 'staff',      'OutboundCreated',          'OutboundTransaction', '2', 'a0000000-0000-4000-8000-000000000002', '{"transactionNo":"OUT-2026-00002"}', '2026-12-15 03:40:00');
