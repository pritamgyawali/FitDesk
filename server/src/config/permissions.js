/**
 * Central permission map - source of truth for role-based access.
 * Action -> allowed actor roles/types.
 * Gym actors: owner, receptionist, trainer
 * Admin actors: platform, franchise
 */
export const ACTIONS = {
  // Members
  'members.view':            { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },
  'members.create':          { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'members.edit':            { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'members.deactivate':      { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'members.reactivate':      { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },

  // Memberships
  'memberships.view':        { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },
  'memberships.sell':        { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'memberships.renew':       { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'memberships.pause':       { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'memberships.cancel':      { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'memberships.expired_list':{ gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },

  // Payments
  'payments.view':           { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },
  'payments.record':         { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'payments.void':           { gym: ['owner'], admin: ['platform', 'franchise'] },
  'payments.refund':         { gym: ['owner'], admin: ['platform', 'franchise'] },

  // Attendance
  'attendance.view':         { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },
  'attendance.manual':       { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },

  // Expenses / maintenance costs
  'expenses.view':           { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },
  'expenses.log':            { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },

  // Salary / compensation
  'salary.view':             { gym: ['owner'], admin: ['platform', 'franchise'] },
  'salary.manage':           { gym: ['owner'], admin: ['platform', 'franchise'] },

  // Users
  'users.view':              { gym: ['owner'], admin: ['platform', 'franchise'] },
  'users.create':            { gym: ['owner'], admin: ['platform', 'franchise'] },
  'users.edit':              { gym: ['owner'], admin: ['platform', 'franchise'] },
  'users.deactivate':        { gym: ['owner'], admin: ['platform', 'franchise'] },
  'users.reactivate':        { gym: ['owner'], admin: ['platform', 'franchise'] },
  'users.reset_password':    { gym: ['owner'], admin: ['platform', 'franchise'] },

  // Devices
  'devices.view':            { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },
  'devices.create':          { gym: [], admin: ['platform'] },
  'devices.edit':            { gym: [], admin: ['platform', 'franchise'] },
  'devices.regenerate_secret':{ gym: [], admin: ['platform'] },

  // Plans
  'plans.view':              { gym: ['owner', 'receptionist', 'trainer'], admin: ['platform', 'franchise'] },
  'plans.manage':            { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },

  // Billing (service billing / admin billing)
  'billing.view':            { gym: ['owner'], admin: ['platform', 'franchise'] },
  'billing.manage':          { gym: [], admin: ['platform'] },

  // Audit logs
  'audit.view':              { gym: ['owner', 'receptionist'], admin: ['platform', 'franchise'] },

  // Gym settings
  'settings.view':           { gym: ['owner'], admin: ['platform', 'franchise'] },
  'settings.edit':           { gym: ['owner'], admin: ['platform', 'franchise'] },
};

export function canActor(actor, action) {
  const def = ACTIONS[action];
  if (!def) return false;
  if (actor.type === 'admin') return def.admin.includes(actor.adminType);
  if (actor.type === 'gym') return def.gym.includes(actor.role);
  return false;
}

export function allowedActionsForActor(actor) {
  return Object.keys(ACTIONS).filter((a) => canActor(actor, a));
}

export function requireAction(action) {
  return (req, _res, next) => {
    const actor = req.admin
      ? { type: 'admin', adminType: req.admin.adminType }
      : req.user
        ? { type: 'gym', role: req.user.role }
        : null;
    if (!actor) return next(Object.assign(new Error('Not authenticated'), { status: 401 }));
    if (!canActor(actor, action)) return next(Object.assign(new Error('Forbidden'), { status: 403 }));
    next();
  };
}
