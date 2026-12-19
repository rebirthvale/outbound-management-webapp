# WMS: Outbound Management

The Outbound Management module of a Warehouse Management System: create, edit, view and confirm outbound transactions. It is a service-oriented backend (Node.js, Express, MySQL with one database per service) and a web application that talks only to the API Gateway.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

### Option A: quick demo, without installing MySQL

```
npm install
npm run demo
```

Open **http://localhost:3000**. The first run downloads a temporary MySQL server. **The data goes back to the seed data each time you start it.** Press Ctrl+C to stop.

### Option B: with your own MySQL 8 server (data is kept)

1. `npm install`
2. Copy `.env.example` to `.env`. Fill in `DB_ADMIN_PASSWORD` (your MySQL root password) and `JWT_SECRET`.
3. `npm run db:reset` creates the databases, the service accounts and the seed data. **It deletes existing data in these tables**, so run it only the first time or to start over. You can also run the files in `database/` in order in MySQL Workbench.
4. `npm start`, then open **http://localhost:3000**

### Demo accounts

| Role | Username | Password | May do |
|---|---|---|---|
| Warehouse Staff | `staff` | `Staff@123` | View, create, edit |
| Warehouse Supervisor | `supervisor` | `Supervisor@123` | View, edit, verify |
| Administrator | `admin` | `Admin@123` | View, activity log |
| Super Admin | `superadmin` | `SuperAdmin@123` | Everything |

## Architecture

| Layer | Component | Port | Database | Folder |
|---|---|---|---|---|
| Consumer | Web Application | 3000 | – | `frontend/` |
| Gateway | API Gateway | 4000 | – | `backend/gateway-layer/api-gateway/` |
| Gateway | Auth Service | 4001 | `auth_db` | `backend/gateway-layer/auth-service/` |
| Gateway | Service Registry | in memory | – | `backend/infrastructure/service-registry.js` |
| Task | Outbound Orchestration Service | 4002 | – | `backend/task-layer/outbound-orchestration-service/` |
| Task | Message Broker | in memory | – | `backend/infrastructure/message-broker.js` |
| Entity / utility | Validation Service | 4003 | – | `backend/entity-utility-layer/validation-service/` |
| Entity / utility | Inventory Service | 4004 | `inventory_db` | `backend/entity-utility-layer/inventory-service/` |
| Entity / utility | Outbound Transaction Service | 4005 | `transaction_db` | `backend/entity-utility-layer/outbound-transaction-service/` |
| Entity / utility | Activity Log Service | 4006 | `activity_log_db` | `backend/entity-utility-layer/activity-log-service/` |
| Data | Four MySQL databases | 3306 | | `database/` |

- Each service is its own Express app on its own port, and services call each other over HTTP. `backend/server.js` starts them all in one Node.js process so they can share the in-memory registry and broker.
- Each service has its own MySQL account that can open only its own database, so MySQL itself enforces database-per-service.
- The gateway checks the JWT and the role. Each service checks the token again.
- Services 4001–4006 accept connections only from this computer.

### `POST /api/v1/outbounds` (start here for the code walkthrough)

`backend/task-layer/outbound-orchestration-service/create-outbound.js`

| Step | Service called | If it fails |
|---|---|---|
| 1. Validate the input | Validation Service | `400`, nothing to undo |
| 2. Reserve the stock | Inventory Service | `409`, nothing to undo |
| 3. Create the transaction (`Queued`) | Outbound Transaction Service | Release the stock, `500` |
| 4. Commit the stock | Inventory Service | Release the stock, cancel the transaction, `500` |
| 5. Publish `OutboundCreated` | Message Broker, then Activity Log Service | The request is not affected |

A reference number that is already used is found in step 3. The stock is released and the client receives `409`.

## Public endpoints (API Gateway, port 4000)

| Method and path | Roles | Status codes |
|---|---|---|
| `POST /api/v1/auth/login` | Public | 200, 400, 401 |
| `POST /api/v1/outbounds` | Staff, Super Admin | 200, 201, 400, 401, 403, 409, 500 |
| `PATCH /api/v1/outbounds/:transactionId` | Staff, Supervisor, Super Admin | 200, 400, 401, 403, 404, 409, 500 |
| `GET /api/v1/outbound-transactions` (`dateFrom`, `dateTo`, `status`, `search`, `page`, `limit`) | All | 200, 400 |
| `GET /api/v1/outbound-transactions/:transactionId` | All | 200, 404 |
| `PATCH /api/v1/outbound-transactions/:transactionId/confirm` | Supervisor, Super Admin | 200, 400, 404, 409 |
| `PATCH /api/v1/outbound-transactions/:transactionId/review` | Supervisor, Super Admin | 200, 400, 404, 409 |
| `POST /api/v1/validations/outbound` | All | 200, 400 |
| `GET /api/v1/inventory/items` | All | 200 |
| `GET /api/v1/inventory/items/:itemId/stock` | All | 200, 404 |
| `GET /api/v1/activity-logs` (`userId`, `action`, `page`, `limit`) | Administrator, Super Admin | 200, 400, 403 |

The other endpoints of the design (reserve, commit, release and adjust stock; create, update and cancel a transaction record; record activity) are internal, and the gateway does not route them.

Every error has the same form: `{ "code", "message", ...details, "correlationId" }`. The `correlationId` is left out when the gateway itself refuses the request (401, 403).

### Rules worth knowing

- The stock is deducted when an outbound is **created**. Confirming does not change the stock, also when the verified quantity differs.
- Saving an edit of a `Needs Review` transaction sends it back to `Queued`, to be verified again.
- If `POST /outbounds` is repeated with the same `Idempotency-Key`, it returns the first transaction with `200`.
- A reference number can be used again after its transaction was cancelled.

## Testing

**Postman:** import `postman/WMS_Outbound_Management.postman_collection.json`. Run folder 1 (Login) first, because it saves the tokens the other folders use.

To show the saga rollback, folder 3 sends the header `X-Simulate-Failure: commit` (or `create`), which makes that step return `500`. It works only when `ENABLE_FAULT_INJECTION=true`. Set it to `false` outside of a demo.

**Automated tests:** `npm test` runs the whole system on a temporary MySQL server, on ports 5300–5406.

## Limits

- The Message Broker is in memory. Audit events that were not saved yet are lost if the process stops.
- If the process stops in the middle of a saga, the rollback does not run. The stock then stays reserved until it is corrected by hand.
- The demo accounts and database passwords are public. Change them before putting this on a server, and use HTTPS.
