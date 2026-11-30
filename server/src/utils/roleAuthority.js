import HttpError from './httpError.js';

export const ROLE_LEVELS = {
  platform: 50,
  franchise: 40,
  owner: 30,
  receptionist: 20,
  trainer: 10,
};

export function roleLevel(role) {
  return ROLE_LEVELS[role] ?? 0;
}

export function assertRoleAssignable(actor, roleToAssign) {
  const actorLevel = actor.type === 'admin' ? roleLevel(actor.adminType) : roleLevel(actor.role);
  const targetLevel = roleLevel(roleToAssign);
  if (targetLevel >= actorLevel) {
    throw new HttpError(403, 'Cannot assign a role at or above your own level');
  }
}

export function assertCanManageTarget({
  actor,
  target,
  action = 'manage',
}) {
  const actorLevel = actor.type === 'admin' ? roleLevel(actor.adminType) : roleLevel(actor.role);
  const targetLevel = target.type === 'admin' ? roleLevel(target.adminType ?? target.role) : roleLevel(target.role);

  if (targetLevel >= actorLevel) {
    throw new HttpError(403, `Cannot ${action} a user with equal or higher role`);
  }

  if (actor.type === 'admin') {
    if (actor.adminType === 'platform') return;
    if (actor.adminType === 'franchise') {
      if (target.type === 'gym') {
        if (target.franchiseId == null || Number(target.franchiseId) !== Number(actor.franchiseId)) {
          throw new HttpError(403, 'Cross-franchise access denied');
        }
        return;
      }
      if (target.type === 'admin') {
        if (target.adminType !== 'franchise' || Number(target.franchiseId) !== Number(actor.franchiseId)) {
          throw new HttpError(403, 'Cannot manage this admin');
        }
        return;
      }
    }
    throw new HttpError(403, 'Access denied');
  }

  if (target.type !== 'gym') throw new HttpError(403, 'Cannot manage this target');
  if (Number(actor.gymId) !== Number(target.gymId)) throw new HttpError(403, 'Cross-gym access denied');
}

export function actorFromReq(req) {
  if (req.admin) {
    return { type: 'admin', adminType: req.admin.adminType, id: req.admin.id, franchiseId: req.admin.franchiseId ?? null };
  }
  return { type: 'gym', role: req.user.role, id: req.user.id, gymId: req.user.gym_id };
}
