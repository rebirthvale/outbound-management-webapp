-- =====================================================================
-- One MySQL account per service. Each account can reach ONLY its own
-- database, so MySQL itself enforces the database-per-service rule.
-- Development passwords: they must match the *_DB_PASSWORD values in .env
-- =====================================================================
CREATE USER IF NOT EXISTS 'wms_auth'@'%'         IDENTIFIED BY 'wms_auth_pw';
CREATE USER IF NOT EXISTS 'wms_inventory'@'%'    IDENTIFIED BY 'wms_inventory_pw';
CREATE USER IF NOT EXISTS 'wms_transaction'@'%'  IDENTIFIED BY 'wms_transaction_pw';
CREATE USER IF NOT EXISTS 'wms_activity_log'@'%' IDENTIFIED BY 'wms_activity_log_pw';

GRANT SELECT                         ON auth_db.*         TO 'wms_auth'@'%';
GRANT SELECT, INSERT, UPDATE         ON inventory_db.*    TO 'wms_inventory'@'%';
GRANT SELECT, INSERT, UPDATE         ON transaction_db.*  TO 'wms_transaction'@'%';
GRANT SELECT, INSERT                 ON activity_log_db.* TO 'wms_activity_log'@'%';
