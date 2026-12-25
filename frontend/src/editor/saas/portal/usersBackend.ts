import type { UsersBackend } from "@processor/api/usersBackend";
import { apiClient } from "@processor/api/http";
import {
  fetchWallet,
  refreshWalletCache,
  type Wallet,
} from "@processor/api/billing";
import { walletQuery } from "@processor/queries/wallet";
import { tryGetPortalQueryClient } from "@processor/queryClient";
import { qk } from "@processor/queries/keys";
import {
  ROLES,
  relativeTime,
  type AdminAuthConfig,
  type InviteResult,
  type Member,
  type PendingInvitation,
  type RoleId,
  type UsersResponse,
} from "@processor/api/users";
import type { Team } from "@processor/api/teams";
import type { Tier } from "@processor/contexts/TierContext";

/**
 * SaaS build: the Users page runs as a team leader against SaasTeamController
 * (`/api/v1/team/*`), not the ROLE_ADMIN admin endpoints (which 403 for SaaS's
 * ROLE_USER accounts). Shapes here mirror SaasTeamController's DTOs and are
 * mapped onto the shared portal `Member` / `UsersResponse` types. Same paths the
 * editor's SaaSTeamContext uses.
 */

/* ── SaasTeamController DTOs ─────────────────────────────────────────────── */

interface TeamDetailsDTO {
  teamId: number;
  name: string;
  teamType: string;
  isPersonal: boolean;
  memberCount: number;
  seatCount: number;
  seatsUsed: number;
  maxSeats: number | null;
  isLeader: boolean;
  current?: boolean;
  currentUserId?: number;
  companySsoManaged?: boolean;
}

interface TeamMemberDTO {
  id: number;
  username: string;
  email: string;
  /** "LEADER" | "MEMBER". */
  role: string;
  joinedAt?: string;
  /** ISO instant. Null unless the viewer leads the team; null too if never signed in. */
  lastSignInAt?: string | null;
}

interface InvitationDTO {
  invitationId: number;
  teamName: string;
  inviterEmail: string;
  inviteeEmail: string;
  invitationToken: string;
  /** "PENDING" | "ACCEPTED" | "REJECTED" | "CANCELLED" | "EXPIRED". */
  status: string;
  expiresAt?: string;
}

/**
 * A dash, not "Never": a null sign-in also means "hidden from this viewer", and
 * an all-dash roster hides the column outright.
 */
const NO_ACTIVITY = "-";

/** Free teams have a finite allowance; only an explicit unlimited entitlement has no limit. */
function normalizeSeatLimit(max: number | null | undefined): number | null {
  if (max === null || max === 2147483647) return null;
  if (max === undefined || !Number.isSafeInteger(max) || max < 0)
    throw new Error("Team allowance could not be resolved");
  return max;
}

/** True only when the ISO expiry is present, parseable, and in the past. */
function isExpired(iso: string | undefined): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && ts <= Date.now();
}

/**
 * The leader's manageable team. Prefer a real (non-personal) team they lead,
 * then any team they lead, then their first team. Returns null when the user has
 * no teams at all.
 */
async function resolveTeam(): Promise<TeamDetailsDTO | null> {
  const fetchMy = () =>
    apiClient.local.json<TeamDetailsDTO[]>("/api/v1/team/my");
  // fetchUsers and fetchTeams both resolve the team; share one /team/my via the
  // query cache. fetchQuery (not ensureQueryData) so the shared entry honours
  // both staleTime — two callers in one mount dedupe to a single request — AND
  // invalidation: refresh() invalidates qk.teamMy(), so the next resolve after a
  // rename/remove refetches instead of returning the stale team. Falls back to a
  // direct fetch when no portal client is mounted (e.g. a unit test).
  const client = tryGetPortalQueryClient();
  const teams = client
    ? await client.fetchQuery({ queryKey: qk.teamMy(), queryFn: fetchMy })
    : await fetchMy();
  if (!teams || teams.length === 0) return null;
  if (teams.some((t) => t.current !== undefined)) {
    return teams.find((t) => t.current) ?? null;
  }
  return (
    teams.find((t) => t.isLeader && !t.isPersonal) ??
    teams.find((t) => t.isLeader) ??
    teams[0]
  );
}

/** Joins the wallet request the page already has running. Never an older copy: seats must match. */
function resolveWallet(): Promise<Wallet> {
  const client = tryGetPortalQueryClient();
  return client
    ? client.fetchQuery({ ...walletQuery(true), staleTime: 0 })
    : fetchWallet();
}

/** Map a SaasTeamController member onto the portal Member. */
function toMember(dto: TeamMemberDTO, team: TeamDetailsDTO): Member {
  const isLeader = dto.role === "LEADER";
  const role: RoleId = isLeader ? "team_owner" : "member";
  return {
    id: String(dto.id),
    // An invited member may have no username yet; their email is the only name
    // the roster can show.
    name: dto.username ?? dto.email,
    email: dto.email ?? dto.username,
    username: dto.username,
    role,
    teamLead: isLeader,
    teamId: team.teamId,
    teamName: team.name,
    isSelf:
      team.currentUserId !== undefined
        ? dto.id === team.currentUserId
        : isLeader && team.isLeader,
    // Leaders hold portal (processor) access via the role-based default policy;
    // members don't by default. Drives the roster's access chip.
    canAccessPortal: isLeader,
    status: "active",
    lastActive: dto.lastSignInAt ? relativeTime(dto.lastSignInAt) : NO_ACTIVITY,
    authority: "ROLE_USER",
  };
}

/** Map a SaasTeamController invitation onto the portal PendingInvitation. */
function toInvitation(dto: InvitationDTO): PendingInvitation {
  return {
    id: dto.invitationId,
    email: dto.inviteeEmail,
    invitedBy: dto.inviterEmail,
    expiresAt: dto.expiresAt,
  };
}

export const usersBackend: UsersBackend = {
  async fetchUsers(tier: Tier): Promise<UsersResponse> {
    const team = await resolveTeam();
    if (!team) {
      return {
        summary: {
          totalMembers: 0,
          pendingInvites: 0,
          seatsUsed: 0,
          seatLimit: null,
        },
        members: [],
        roles: ROLES,
        access: { tier, seatsUsed: 0, seatLimit: null },
        mailEnabled: true,
        emailInvitesEnabled: true,
        invitations: [],
      };
    }

    const [memberDtos, invitationDtos, wallet] = await Promise.all([
      apiClient.local.json<TeamMemberDTO[]>(
        `/api/v1/team/${team.teamId}/members`,
      ),
      // Invitations are leader-only; skip the call (would 403) if we resolved a
      // team the user only belongs to.
      team.isLeader
        ? apiClient.local.json<InvitationDTO[]>(
            `/api/v1/team/${team.teamId}/invitations`,
          )
        : [],
      resolveWallet(),
    ]);

    const members = (memberDtos ?? []).map((m) => toMember(m, team));
    // Only genuinely-live invites: PENDING, and not past expiry. The backend
    // returns every status and flips PENDING->EXPIRED on a daily sweep, so a
    // past-expiry PENDING row can linger for up to a day - drop it here.
    const invitations = (invitationDtos ?? [])
      .filter((i) => i.status === "PENDING" && !isExpired(i.expiresAt))
      .map(toInvitation);
    if (
      wallet.teamId !== team.teamId ||
      !Number.isSafeInteger(wallet.team.usersInUse) ||
      wallet.team.usersInUse < 0
    )
      throw new Error("Team capacity could not be resolved");
    const seatLimit = normalizeSeatLimit(team.maxSeats);
    const seatsUsed = wallet.team.usersInUse;

    return {
      summary: {
        totalMembers: members.length,
        pendingInvites: invitations.length,
        seatsUsed,
        seatLimit,
      },
      members,
      roles: ROLES,
      access: { tier, seatsUsed, seatLimit },
      mailEnabled: true,
      emailInvitesEnabled: !team.companySsoManaged,
      companySsoManaged: team.companySsoManaged,
      invitations,
    };
  },

  async fetchTeams(): Promise<Team[]> {
    const team = await resolveTeam();
    if (!team) return [];
    return [
      {
        id: team.teamId,
        name: team.name,
        userCount: team.memberCount,
        owners: [],
        isPersonal: team.isPersonal,
      },
    ];
  },

  fetchAuthConfig(): Promise<AdminAuthConfig> {
    // SaaS is Supabase-authed: no direct password create, no self-hosted
    // OAuth/SAML provider list. Static, no network call (the login probe is an
    // admin/self-hosted endpoint).
    return Promise.resolve({
      canDirectCreate: false,
      hasOauth: false,
      hasSaml: false,
    });
  },

  async inviteMember(
    email: string,
    _role: Extract<RoleId, "admin" | "member">,
    teamId?: number,
  ): Promise<InviteResult> {
    // SaaS invitations are always plain members; role is ignored.
    const tid = teamId ?? (await resolveTeam())?.teamId;
    if (tid == null) throw new Error("No team to invite to");
    await apiClient.local.json(`/api/v1/team/invite`, {
      method: "POST",
      body: { teamId: tid, email },
    });
    await refreshWalletCache().catch(() => {});
    return { successCount: 1, failureCount: 0 };
  },

  async renameTeam(teamId: number, newName: string): Promise<void> {
    await apiClient.local.json(`/api/v1/team/${teamId}/rename`, {
      method: "POST",
      body: { newName },
    });
  },

  async removeMember(member: Member): Promise<void> {
    if (member.teamId == null) {
      throw new Error("Member has no team to be removed from");
    }
    await apiClient.local.json(
      `/api/v1/team/${member.teamId}/members/${member.id}`,
      { method: "DELETE" },
    );
    await refreshWalletCache().catch(() => {});
  },

  async cancelInvitation(invitationId: number): Promise<void> {
    await apiClient.local.json(`/api/v1/team/invitations/${invitationId}`, {
      method: "DELETE",
    });
    await refreshWalletCache().catch(() => {});
  },
};
