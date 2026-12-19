-- =====================================================================
-- auth_db : owned by the Auth Service only
-- WARNING : re-running this file drops and re-creates the table below.
-- =====================================================================
CREATE DATABASE IF NOT EXISTS auth_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE auth_db;

DROP TABLE IF EXISTS users;
CREATE TABLE users (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  password_hash CHAR(60)     NOT NULL,              -- bcrypt, never plain text
  role          ENUM('Warehouse Staff','Warehouse Supervisor','Administrator','Super Admin') NOT NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Demo passwords: Staff@123, Supervisor@123, Admin@123, SuperAdmin@123
INSERT INTO users (id, username, password_hash, role) VALUES
  (1, 'staff',      '$2b$10$qfjxJgSYaXmdOS/bV5VMOeMEWNl4d2lxRRJxaaAMpHlcZ8wTOaJ4W', 'Warehouse Staff'),
  (2, 'supervisor', '$2b$10$./mgKvJXBSmcZhZog4AvQOeEUmP7J1GF9MpquCRQXVjNREkJXneBK', 'Warehouse Supervisor'),
  (3, 'admin',      '$2b$10$02oboOjrcNB54b4H7ZEOmOME7qG.veiDRPo0KNbngK4.rYWOgixUy', 'Administrator'),
  (4, 'superadmin', '$2b$10$MqtI/hQVRlPN8aYpc9e1K.qn/KWy5jBFaL.QdECcg2nVqmQ/aQLje', 'Super Admin');
