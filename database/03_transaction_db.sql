-- =====================================================================
-- transaction_db : owned by the Outbound Transaction Service only
-- item_id, reservation_id and created_by are plain values, not foreign
-- keys: those records belong to other services' databases.
-- WARNING : re-running this file drops and re-creates the table below.
-- =====================================================================
CREATE DATABASE IF NOT EXISTS transaction_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE transaction_db;

DROP TABLE IF EXISTS outbound_transactions;
CREATE TABLE outbound_transactions (
  transaction_id      INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  transaction_no      VARCHAR(30)  NULL UNIQUE,
  item_id             VARCHAR(20)  NOT NULL,
  quantity            INT          NOT NULL,
  destination         VARCHAR(255) NOT NULL,
  reference_no        VARCHAR(50)  NOT NULL,
  outbound_date       DATE         NOT NULL,
  notes               VARCHAR(500) NULL,
  status              ENUM('Queued','Needs Review','Confirmed','Cancelled') NOT NULL DEFAULT 'Queued',
  reservation_id      CHAR(36)     NOT NULL,
  verified_quantity   INT          NULL,
  override_reason     VARCHAR(500) NULL,
  review_reason       VARCHAR(500) NULL,
  cancel_reason       VARCHAR(500) NULL,
  confirmed_by        VARCHAR(50)  NULL,
  confirmed_at        TIMESTAMP    NULL,
  created_by          INT UNSIGNED NOT NULL,
  created_by_username VARCHAR(50)  NOT NULL,
  idempotency_key     VARCHAR(100) NULL,
  version             INT UNSIGNED NOT NULL DEFAULT 1,   -- optimistic locking
  created_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- A reference number is unique among live transactions only, so it can be
  -- used again after a saga rollback has cancelled the first attempt.
  active_reference_no VARCHAR(50) GENERATED ALWAYS AS (IF(status = 'Cancelled', NULL, reference_no)) STORED,
  CONSTRAINT uq_active_reference UNIQUE (active_reference_no),
  CONSTRAINT uq_idempotency UNIQUE (created_by, idempotency_key),
  CONSTRAINT chk_outbound_qty CHECK (quantity > 0),
  INDEX idx_date_status (outbound_date, status)
) ENGINE=InnoDB;

INSERT INTO outbound_transactions
  (transaction_id, transaction_no, item_id, quantity, destination, reference_no, outbound_date, notes, status,
   reservation_id, verified_quantity, review_reason, cancel_reason, confirmed_by, confirmed_at,
   created_by, created_by_username, created_at) VALUES
  (1, 'OUT-2026-00001', 'ITM-001', 10, 'Surabaya Distribution Center', 'DO-2026-1001', '2026-12-15', 'Fragile, keep dry', 'Queued',
   '11111111-1111-4111-8111-111111111111', NULL, NULL, NULL, NULL, NULL, 1, 'staff', '2026-12-14 02:15:00'),
  (2, 'OUT-2026-00002', 'ITM-003', 200, 'Malang Retail Store', 'DO-2026-1002', '2026-12-16', NULL, 'Queued',
   '22222222-2222-4222-8222-222222222222', NULL, NULL, NULL, NULL, NULL, 1, 'staff', '2026-12-15 03:40:00'),
  (3, 'OUT-2026-00003', 'ITM-002', 50, 'Sidoarjo Warehouse', 'DO-2026-1003', '2026-12-14', 'Deliver to gate 2', 'Needs Review',
   '33333333-3333-4333-8333-333333333333', 45, 'Only 45 rolls were found at the packing area', NULL, NULL, NULL, 1, 'staff', '2026-12-13 01:05:00'),
  (4, 'OUT-2026-00004', 'ITM-004', 15, 'Gresik Factory', 'DO-2026-1004', '2026-12-10', NULL, 'Confirmed',
   '44444444-4444-4444-8444-444444444444', 15, NULL, NULL, 'supervisor', '2026-12-10 07:30:00', 4, 'superadmin', '2026-12-09 08:20:00'),
  (5, 'OUT-2026-00005', 'ITM-005', 2, 'Jakarta Hub', 'DO-2026-1005', '2026-12-08', NULL, 'Cancelled',
   '55555555-5555-4555-8555-555555555555', NULL, NULL, 'Saga rollback: commitReservation failed', NULL, NULL, 1, 'staff', '2026-12-07 04:00:00');
