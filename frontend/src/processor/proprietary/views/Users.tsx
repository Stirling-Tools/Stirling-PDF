import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@editor/auth/UseSession";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, EmptyState, Skeleton, StatusBadge, Tooltip } from "@editor/ui";
import {
  claimTeamOwnership,
  changeMemberRole,
  disableMemberMfa,
  setMemberSuspended,
  unlockMember,
  type Member,
  type PendingInvitation,
  type PortalAccessState,
  type RoleId,
} from "@processor/api/users";
import { usersBackend } from "@editor/portal/usersBackend";
import {
  createGrant,
  revokeGrant,
  type ResourceGrant,
} from "@processor/api/access";
import { deleteTeam as apiDeleteTeam, type Team } from "@processor/api/teams";
import { errorMessage } from "@processor/api/http";
import { usersCapabilities as buildCaps } from "@editor/portal/usersCapabilities";
import type { UsersCapabilities } from "@processor/api/usersCapabilities";
import { useSeatManagement } from "@editor/portal/seatManagement";
import { UsersDirectory } from "@processor/components/users/UsersDirectory";
import { PendingInvitations } from "@processor/components/users/PendingInvitations";
import { InviteMemberModal } from "@processor/components/users/InviteMemberModal";
import { NewTeamModal } from "@processor/components/users/NewTeamModal";
import { ResetPasswordModal } from "@processor/components/users/ResetPasswordModal";
import { MoveToTeamModal } from "@processor/components/users/MoveToTeamModal";
import { RenameTeamModal } from "@processor/components/users/RenameTeamModal";
import { ConfirmModal } from "@processor/components/users/ConfirmModal";
import { seatsLabel } from "@processor/components/users/format";
import { useUsersData } from "@processor/views/usersData";
import {
  OwnershipTransferModal,
  type OwnershipStatus,
} from "@editor/components/shared/ownership/OwnershipTransferModal";
import { ownershipAdapter, pendingOwnership } from "@processor/api/ownership";
import { useUI } from "@processor/contexts/UIContext";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface Confirm {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  action: () => Promise<unknown>;
}

/**
 * Users page: the org roster, teams, and portal-access management. Mutation
 * handlers call `refresh` to invalidate the shared caches (see useUsersData).
 */
export function Users() {
  const { t } = useTranslation();
  const { refreshSession } = useAuth();
  const { openLinkModal } = useUI();
  const [ownershipTarget, setOwnershipTarget] = useState<Pick<
    Member,
    "id" | "name" | "email" | "teamId"
  > | null>(null);
  const [pendingTransfer, setPendingTransfer] =
    useState<OwnershipStatus | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const { usersState, grantsState, teamsState, authState, refresh } =
    useUsersData();

  // Who the viewer is, read off their own row in the roster the backend just
  // returned. Only an org owner or a team lead may change anything here; for
  // everyone else the roster is a directory, so the management controls come
  // off rather than standing there returning 403.
  const viewer = usersState.data?.members.find((m) => m.isSelf) ?? null;
  const canManage =
    viewer !== null
      ? viewer.role === "admin" || viewer.teamLead === true
      : // Not in the roster we were served: only an empty one is safe to offer
        // controls for, so the first member can still be invited.
        (usersState.data?.members.length ?? 0) === 0;
  const caps = useMemo<UsersCapabilities>(
    () =>
      canManage
        ? buildCaps
        : {
            ...buildCaps,
            changeRole: false,
            transferOwnership: false,
            createTeam: false,
            deleteTeam: false,
            renameTeam: false,
            emailInvite: false,
            manageInvitations: false,
            directCreate: false,
            resetPassword: false,
            unlock: false,
            resetMfa: false,
            suspend: false,
            moveTeam: false,
            manageGrants: false,
            removeMember: false,
          },
    [canManage],
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteTeamId, setInviteTeamId] = useState<number | null>(null);
  const [newTeamOpen, setNewTeamOpen] = useState(false);
  const [resetPwMember, setResetPwMember] = useState<Member | null>(null);
  const [moveMember, setMoveMember] = useState<Member | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  useEffect(() => {
    if (!buildCaps.adminRole || !viewer?.orgOwner || ownershipTarget) return;
    let active = true;
    pendingOwnership()
      .then((value) => {
        if (active) setPendingTransfer(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [viewer?.orgOwner, ownershipTarget]);

  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (searchParams.get("invite") === null) return;
    setInviteOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("invite");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Scroll to and flash the row for ?member=<id> (deep link from the super
  // search), once the roster has rendered; then strip the param. Scoped to the
  // roster so a pending-invitation row sharing the id can't match first.
  const rosterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const memberId = searchParams.get("member");
    if (memberId === null || usersState.loading) return;
    const row = rosterRef.current?.querySelector(
      `[data-row-key="${CSS.escape(memberId)}"]`,
    );
    if (row) {
      row.scrollIntoView({ block: "center" });
      row.classList.add("portal-users__row--flash");
      window.setTimeout(
        () => row.classList.remove("portal-users__row--flash"),
        1600,
      );
    }
    const next = new URLSearchParams(searchParams);
    next.delete("member");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, usersState.loading]);

  // PORTAL grants held by a whole team (principalId = teamId); members inherit these.
  const grantByTeam = useMemo(() => {
    const m = new Map<number, ResourceGrant>();
    for (const g of grantsState.data ?? []) {
      if (g.principalType === "TEAM") m.set(g.principalId, g);
    }
    return m;
  }, [grantsState.data]);

  const members = useMemo<Member[]>(() => {
    const grantByUser = new Map<string, ResourceGrant>();
    for (const g of grantsState.data ?? []) {
      if (g.principalType === "USER") grantByUser.set(String(g.principalId), g);
    }
    return (usersState.data?.members ?? []).map((raw) => {
      // Enforce the no-ROLE_ADMIN-on-SaaS rule: clamp any stray admin to member.
      const m: Member =
        !caps.adminRole && raw.role === "admin"
          ? { ...raw, role: "member" }
          : raw;
      // Presence is the server's authoritative decision (roster DTO's portalAccess, the same
      // canAccessPortal /me uses), so a stricter/looser default policy can't drift. The grant
      // maps only pick the display sub-state: which source, and whether the chip is removable.
      let portalAccess: PortalAccessState;
      let portalGrantId: number | undefined;
      if (!m.canAccessPortal) portalAccess = "none";
      else if (m.role === "admin") portalAccess = "admin";
      else if (grantByUser.has(m.id)) {
        portalAccess = "granted"; // a per-user grant is the removable source
        portalGrantId = grantByUser.get(m.id)!.id;
      } else if (m.teamId != null && grantByTeam.has(m.teamId))
        portalAccess = "team";
      else portalAccess = "role"; // access via the default policy (e.g. team lead)
      return { ...m, portalAccess, portalGrantId };
    });
  }, [usersState.data?.members, grantsState.data, grantByTeam]);

  const processorTeamIds = useMemo(
    () => new Set(grantByTeam.keys()),
    [grantByTeam],
  );

  const teams = teamsState.data ?? [];
  // A personal team can't be left, and the last owner must hand the team on
  // first (the server refuses otherwise), so the button says why up front.
  const leavableTeam =
    caps.leaveTeam && viewer?.teamId != null
      ? teams.find(
          (team) => team.id === viewer.teamId && team.isPersonal === false,
        )
      : undefined;
  const viewerIsLastOwner =
    viewer?.teamLead === true &&
    members.filter((m) => m.teamLead && m.teamId === viewer.teamId).length <= 1;
  // Pending invites ride along with the roster fetch (SaaS); empty on self-hosted.
  const invitations = usersState.data?.invitations ?? [];
  const mailEnabled = usersState.data?.mailEnabled ?? false;
  // Email invites need SMTP + mail.enableInvites on self-hosted; SaaS (no directCreate path)
  // always has email via Supabase, so it isn't gated on a self-hosted mail config.
  const canEmailInvite =
    caps.emailInvite &&
    (caps.directCreate
      ? (usersState.data?.emailInvitesEnabled ?? false)
      : true);
  // Either route to a new member: an emailed invite, or creating the account
  // outright. With neither, the invite controls have nothing to open.
  const canAddMembers = canEmailInvite || caps.directCreate;
  // Licence seats, from the same roster fetch. A null limit is an unlimited
  // licence, which still shows the count; no summary at all (SaaS) shows nothing.
  const summary = usersState.data?.summary;
  const seats = summary
    ? {
        used: summary.seatsUsed,
        limit: summary.seatLimit,
        full:
          summary.seatLimit !== null && summary.seatsUsed >= summary.seatLimit,
      }
    : null;
  const seatManagement = useSeatManagement();
  // A full licence blocks every route to a new member: the backend rejects the
  // create/invite either way, so the controls say so instead of failing late.
  const seatsFull = seats?.full === true;
  const seatsFullHint = t(
    "users.seats.full",
    "Every licensed seat is in use. Free one up, or raise the seat count, to add anyone else.",
  );
  const loading = usersState.loading && usersState.data === null;
  const loadError = !usersState.loading && usersState.error !== null;
  const isEmpty = !usersState.loading && !loadError && members.length === 0;

  function run(action: () => Promise<unknown>) {
    setActionError(null);
    setActionBusy(true);
    return (
      action()
        .catch((error) => setActionError(errorMessage(error)))
        // Refetch on success AND failure: a multi-step mutation (e.g. changeMemberRole)
        // has no rollback, so a mid-sequence failure must resync the roster to real state.
        .finally(() => {
          setActionBusy(false);
          refresh();
        })
    );
  }

  function changeRole(member: Member, role: RoleId) {
    run(() => changeMemberRole(member, role));
  }
  function grantProcessor(member: Member) {
    run(() =>
      createGrant({
        resourceType: "PORTAL",
        resourceId: "",
        principalType: "USER",
        principalId: Number(member.id),
        permission: "USE",
      }),
    );
  }
  function revokeProcessor(member: Member) {
    if (!member.portalGrantId) return;
    run(() => revokeGrant(member.portalGrantId!));
  }
  // Grant/revoke Processor for a whole team (a TEAM-principal PORTAL grant).
  function grantTeamProcessor(team: Team) {
    run(() =>
      createGrant({
        resourceType: "PORTAL",
        resourceId: "",
        principalType: "TEAM",
        principalId: team.id,
        permission: "USE",
      }),
    );
  }
  function revokeTeamProcessor(team: Team) {
    const grant = grantByTeam.get(team.id);
    if (!grant) return;
    run(() => revokeGrant(grant.id));
  }
  function openInvite(teamId: number | null) {
    setInviteTeamId(teamId);
    setInviteOpen(true);
  }
  function openNewTeam() {
    setNewTeamOpen(true);
  }

  // Kebab actions
  function toggleEnabled(member: Member) {
    run(() => setMemberSuspended(member, member.status !== "suspended"));
  }
  function unlock(member: Member) {
    run(() => unlockMember(member));
  }
  function disableMfa(member: Member) {
    setConfirm({
      title: t("users.confirm.disableMfaTitle", "Reset MFA"),
      body: t(
        "users.confirm.disableMfaBody",
        "Remove {{name}}'s MFA enrolment? They'll set it up again on next login if required.",
        { name: member.name },
      ),
      confirmLabel: t("users.action.disableMfa", "Reset MFA"),
      action: () => disableMemberMfa(member),
    });
  }
  function transferOwner(member: Member) {
    setOwnershipTarget(member);
  }

  function removeUser(member: Member) {
    // SaaS removes from the team (the account survives); self-hosted deletes the account.
    const teamScope = caps.removeScope === "team";
    setConfirm({
      title: t("users.confirm.removeTitle", "Remove member"),
      body: teamScope
        ? t(
            "users.confirm.removeTeamBody",
            "Remove {{name}} from the team? They keep their account but lose access to this team's resources.",
            { name: member.name },
          )
        : t(
            "users.confirm.removeBody",
            "Permanently remove {{name}} from the organization? This cannot be undone.",
            { name: member.name },
          ),
      confirmLabel: teamScope
        ? t("users.action.removeTeam", "Remove from team")
        : t("users.action.remove", "Remove from org"),
      danger: true,
      action: () => usersBackend.removeMember(member),
    });
  }
  function cancelInvite(invitation: PendingInvitation) {
    setConfirm({
      title: t("users.confirm.cancelInviteTitle", "Cancel invitation"),
      body: t(
        "users.confirm.cancelInviteBody",
        "Cancel the invitation to {{email}}? They won't be able to join with the current link.",
        { email: invitation.email },
      ),
      confirmLabel: t("users.action.cancelInvite", "Cancel invitation"),
      danger: true,
      action: () => usersBackend.cancelInvitation(invitation.id),
    });
  }
  function leaveTeam(team: Team) {
    setConfirm({
      title: t("users.confirm.leaveTeamTitle", "Leave team"),
      body: t(
        "users.confirm.leaveTeamBody",
        "Leave {{name}}? You keep your account but lose access to this team's resources and plan.",
        { name: team.name },
      ),
      confirmLabel: t("users.action.leaveTeam", "Leave team"),
      danger: true,
      action: async () => {
        await usersBackend.leaveTeam(team.id);
        await refreshSession();
      },
    });
  }
  function deleteTeamAction(team: Team) {
    setConfirm({
      title: t("users.confirm.deleteTeamTitle", "Delete team"),
      body: t(
        "users.confirm.deleteTeamBody",
        "Delete the {{name}} team? The team must be empty first - move its members to another team, and it can't still own any integration configs.",
        { name: team.name },
      ),
      confirmLabel: t("users.action.deleteTeam", "Delete team"),
      danger: true,
      action: () => apiDeleteTeam(team.id),
    });
  }

  return (
    <div className="portal-users">
      <header className="portal-users__head">
        <div>
          <h1 className="portal-users__title">{t("users.title", "Users")}</h1>
          <p className="portal-users__sub">
            {t("users.subtitle2", "Your people, teams, and access levels.")}
          </p>
        </div>
        <div className="portal-users__head-actions">
          {seats && (
            <StatusBadge tone={seats.full ? "warning" : "neutral"}>
              {seatsLabel(t, seats.used, seats.limit)}
            </StatusBadge>
          )}
          {seats?.limit != null && (
            <span>
              {t("users.seats.remaining", "{{count}} seats remaining", {
                count: Math.max(0, seats.limit - seats.used),
              })}
            </span>
          )}
          {seatManagement.available &&
            (viewer?.orgOwner || viewer?.teamLead) && (
              <Button
                fat
                variant="secondary"
                loading={seatManagement.busy}
                onClick={() => seatManagement.open(refresh)}
              >
                {t("users.seats.add", "Add seats")}
              </Button>
            )}
          {leavableTeam &&
            (viewerIsLastOwner ? (
              <Tooltip
                content={t(
                  "users.leaveTeam.lastOwner",
                  "You're this team's only owner. Make another member the owner before you leave.",
                )}
                placement="bottom"
              >
                <Button
                  fat
                  variant="secondary"
                  disabled
                  className="portal-users__blocked"
                >
                  {t("users.action.leaveTeam", "Leave team")}
                </Button>
              </Tooltip>
            ) : (
              <Button
                fat
                variant="secondary"
                disabled={actionBusy}
                onClick={() => leaveTeam(leavableTeam)}
              >
                {t("users.action.leaveTeam", "Leave team")}
              </Button>
            ))}
          {caps.createTeam && (
            <Button fat variant="secondary" onClick={openNewTeam}>
              {t("users.newTeam.action", "+ New team")}
            </Button>
          )}
          {canAddMembers &&
            (seatsFull ? (
              <Tooltip content={seatsFullHint} placement="bottom">
                <Button fat disabled className="portal-users__blocked">
                  {t("users.invite.action", "Invite people")}
                </Button>
              </Tooltip>
            ) : (
              <Button fat onClick={() => openInvite(null)}>
                {t("users.invite.action", "Invite people")}
              </Button>
            ))}
        </div>
      </header>

      {pendingTransfer && viewer?.orgOwner && (
        <div role="status">
          <p className={privateContentClassName}>
            {t(
              "ownership.pending",
              "An ownership transfer to {{name}} is pending.",
              { name: pendingTransfer.targetName },
            )}
          </p>
          <Button
            onClick={() =>
              setOwnershipTarget({
                id: String(pendingTransfer.targetId),
                name: pendingTransfer.targetName,
                email: pendingTransfer.targetEmail ?? "",
              })
            }
          >
            {t("ownership.resume", "Resume transfer")}
          </Button>
        </div>
      )}

      {members.some((member) => member.orgOwner && member.isFirstLogin) && (
        <p role="status">
          {t(
            "users.ownerSetupRequired",
            "The organization owner has not completed first login. Complete setup or ask the server operator to recover ownership before transferring ownership.",
          )}
        </p>
      )}

      {!buildCaps.adminRole &&
        buildCaps.transferOwnership &&
        members.length > 0 &&
        !members.some((m) => m.teamLead) &&
        teams.some((team) => team.isPersonal === false) && (
          <div role="status">
            <p>
              {t(
                "team.recoverBody",
                "An existing member can recover ownership to manage the team and its billing settings.",
              )}
            </p>
            <Button
              disabled={actionBusy}
              onClick={() => {
                const team = teams.find((item) => item.isPersonal === false);
                if (team)
                  void run(async () => {
                    await claimTeamOwnership(team.id);
                    await refreshSession();
                  });
              }}
            >
              {t("team.recoverOwner", "Become team owner")}
            </Button>
          </div>
        )}

      {actionError && (
        <p className="portal-users__error" role="alert">
          {actionError}
        </p>
      )}

      {loading && (
        <div className="portal-users__table-skeleton" aria-hidden>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} height="3.25rem" />
          ))}
        </div>
      )}

      {loadError && (
        <EmptyState
          title={t("users.loadError.title", "Couldn't load members")}
          description={t(
            "users.loadError.description",
            "Something went wrong reaching the backend, or you don't have access. Try again.",
          )}
          actions={
            <Button variant="secondary" onClick={refresh}>
              {t("common.retry", "Retry")}
            </Button>
          }
        />
      )}

      {isEmpty && (
        <EmptyState
          title={t("users.empty.title", "No members yet")}
          description={t(
            "users.empty.description",
            "Invite your team to start collaborating.",
          )}
          actions={
            canAddMembers && !seatsFull ? (
              <Button onClick={() => openInvite(null)}>
                {t("users.invite.action", "Invite people")}
              </Button>
            ) : undefined
          }
        />
      )}

      {caps.manageInvitations && !loading && invitations.length > 0 && (
        <PendingInvitations invitations={invitations} onCancel={cancelInvite} />
      )}

      {!loading && members.length > 0 && (
        <div ref={rosterRef}>
          <UsersDirectory
            members={members}
            teams={teams}
            capabilities={caps}
            onChangeRole={changeRole}
            onGrantProcessor={grantProcessor}
            onRevokeProcessor={revokeProcessor}
            processorTeamIds={processorTeamIds}
            onGrantTeamProcessor={grantTeamProcessor}
            onRevokeTeamProcessor={revokeTeamProcessor}
            onAddToTeam={canAddMembers ? (team) => openInvite(team.id) : null}
            seatsFull={seatsFull}
            onResetPassword={setResetPwMember}
            onMoveToTeam={setMoveMember}
            onToggleEnabled={toggleEnabled}
            onUnlock={unlock}
            onDisableMfa={disableMfa}
            onRemove={removeUser}
            onTransferOwnership={transferOwner}
            onRenameTeam={(team) =>
              setRenameTarget({ id: team.id, name: team.name })
            }
            onDeleteTeam={deleteTeamAction}
          />
        </div>
      )}

      <InviteMemberModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onInvited={refresh}
        teams={teams}
        defaultTeamId={inviteTeamId}
        canDirectCreate={caps.directCreate && authState.data?.canDirectCreate}
        canEmailInvite={canEmailInvite}
        hasOauth={authState.data?.hasOauth}
        hasSaml={authState.data?.hasSaml}
        adminRole={caps.adminRole}
        manageGrants={caps.manageGrants}
        onNotice={setActionError}
      />
      {ownershipTarget && (
        <OwnershipTransferModal
          key={ownershipTarget.id}
          adapter={ownershipAdapter(ownershipTarget, buildCaps.adminRole, () =>
            openLinkModal("reauth"),
          )}
          onClose={() => setOwnershipTarget(null)}
          onTransferred={() => {
            setPendingTransfer(null);
            refresh();
            void refreshSession();
          }}
        />
      )}
      <NewTeamModal
        open={newTeamOpen}
        onClose={() => setNewTeamOpen(false)}
        onCreated={refresh}
      />
      <ResetPasswordModal
        open={resetPwMember !== null}
        member={resetPwMember}
        mailEnabled={mailEnabled}
        onClose={() => setResetPwMember(null)}
        onDone={refresh}
      />
      <MoveToTeamModal
        open={moveMember !== null}
        member={moveMember}
        teams={teams}
        onClose={() => setMoveMember(null)}
        onDone={refresh}
      />
      <RenameTeamModal
        open={renameTarget !== null}
        teamId={renameTarget?.id ?? null}
        currentName={renameTarget?.name ?? ""}
        onClose={() => setRenameTarget(null)}
        onDone={refresh}
      />
      <ConfirmModal
        open={confirm !== null}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.confirmLabel ?? t("common.confirm", "Confirm")}
        danger={confirm?.danger}
        busy={actionBusy}
        onConfirm={() => {
          if (confirm && !actionBusy)
            void run(confirm.action).finally(() => setConfirm(null));
        }}
        onCancel={() => {
          if (!actionBusy) setConfirm(null);
        }}
      />
    </div>
  );
}
