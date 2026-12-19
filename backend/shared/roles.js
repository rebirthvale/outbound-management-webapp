// Role names and the role rules of the Outbound Management module.
const STAFF = 'Warehouse Staff';
const SUPERVISOR = 'Warehouse Supervisor';
const ADMIN = 'Administrator';
const SUPER_ADMIN = 'Super Admin';

module.exports = {
  VIEW_OUTBOUND: [STAFF, SUPERVISOR, ADMIN, SUPER_ADMIN],
  CREATE_OUTBOUND: [STAFF, SUPER_ADMIN],
  EDIT_OUTBOUND: [STAFF, SUPERVISOR, SUPER_ADMIN],
  CONFIRM_OUTBOUND: [SUPERVISOR, SUPER_ADMIN],
  VIEW_ACTIVITY_LOGS: [ADMIN, SUPER_ADMIN],
};
