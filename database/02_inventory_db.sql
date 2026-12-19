-- =====================================================================
-- inventory_db : owned by the Inventory Service only
-- available stock = on_hand - reserved
-- WARNING : re-running this file drops and re-creates the tables below.
-- =====================================================================
CREATE DATABASE IF NOT EXISTS inventory_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE inventory_db;

DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS reservations;
DROP TABLE IF EXISTS items;

CREATE TABLE items (
  item_id    VARCHAR(20)  NOT NULL PRIMARY KEY,
  item_name  VARCHAR(120) NOT NULL,
  unit       VARCHAR(20)  NOT NULL,
  location   VARCHAR(40)  NOT NULL,
  on_hand    INT          NOT NULL,
  reserved   INT          NOT NULL DEFAULT 0,
  updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- Last line of defence: stock can never go below zero (NFR-04)
  CONSTRAINT chk_items_stock CHECK (reserved >= 0 AND on_hand >= reserved)
) ENGINE=InnoDB;

CREATE TABLE reservations (
  reservation_id CHAR(36)    NOT NULL PRIMARY KEY,
  item_id        VARCHAR(20) NOT NULL,
  quantity       INT         NOT NULL,
  reference_no   VARCHAR(50) NOT NULL,
  status         ENUM('HELD','COMMITTED','RELEASED') NOT NULL DEFAULT 'HELD',
  created_at     TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_reservations_item FOREIGN KEY (item_id) REFERENCES items (item_id),
  CONSTRAINT chk_reservations_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

-- Remembers the result of each state-changing call, so a retry is replayed
-- instead of being applied twice.
CREATE TABLE idempotency_keys (
  idem_key   VARCHAR(120) NOT NULL PRIMARY KEY,
  operation  VARCHAR(200) NOT NULL,
  response   TEXT         NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- on_hand is the stock left AFTER the seeded outbound transactions were deducted
INSERT INTO items (item_id, item_name, unit, location, on_hand, reserved) VALUES
  ('ITM-001', 'Barcode Scanner BT-200',       'unit', 'Rack A-01', 120, 0),
  ('ITM-002', 'Thermal Label Roll 100x150mm', 'roll', 'Rack A-04', 450, 0),
  ('ITM-003', 'Corrugated Box Medium',        'pcs',  'Rack B-02', 800, 0),
  ('ITM-004', 'Stretch Film 500mm',           'roll', 'Rack B-05',  60, 0),
  ('ITM-005', 'Hand Pallet Truck 2.5T',       'unit', 'Zone C-01',   5, 0);

INSERT INTO reservations (reservation_id, item_id, quantity, reference_no, status) VALUES
  ('11111111-1111-4111-8111-111111111111', 'ITM-001',  10, 'DO-2026-1001', 'COMMITTED'),
  ('22222222-2222-4222-8222-222222222222', 'ITM-003', 200, 'DO-2026-1002', 'COMMITTED'),
  ('33333333-3333-4333-8333-333333333333', 'ITM-002',  50, 'DO-2026-1003', 'COMMITTED'),
  ('44444444-4444-4444-8444-444444444444', 'ITM-004',  15, 'DO-2026-1004', 'COMMITTED'),
  ('55555555-5555-4555-8555-555555555555', 'ITM-005',   2, 'DO-2026-1005', 'RELEASED');
