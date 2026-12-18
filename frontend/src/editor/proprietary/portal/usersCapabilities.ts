import type { UsersCapabilities } from "@processor/api/usersCapabilities";

/**
 * Self-hosted (proprietary) build: org-admin scope - the full set. Matches the
 * behaviour the Users page had before the flavor seam existed.
 */
export const usersCapabilities: UsersCapabilities = {
  orgGroup: true,
  transferOwnership: true,
  changeRole: true,
  adminRole: true,
  createTeam: true,
  deleteTeam: true,
  renameTeam: true,
  emailInvite: true,
  manageInvitations: false,
  directCreate: true,
  resetPassword: true,
  unlock: true,
  resetMfa: true,
  suspend: true,
  moveTeam: true,
  seats: false,
  manageGrants: true,
  removeScope: "org",
  removeMember: true,
  leaveTeam: false,
  listingRequiresAdmin: true,
};
