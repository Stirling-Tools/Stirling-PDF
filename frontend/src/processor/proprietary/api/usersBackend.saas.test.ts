// @vitest-environment jsdom
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import {
  teamSaasHandlers,
  resetTeamSaasStore,
} from "@processor/mocks/handlers/teamSaas";

// apiClient.local attaches a stored bearer + (transitively) touches the Supabase
// client at import; stub both so the local transport stays hermetic. MSW
// intercepts the relative /api/v1/team/* URLs regardless of the (absent) token.
vi.mock("@editor/auth", () => ({
  getStoredToken: () => null,
  clearStoredToken: vi.fn(),
}));
vi.mock("@editor/auth/supabase/supabaseClient", () => ({
  getSupabaseClient: () => null,
  configureSupabase: vi.fn(),
}));
vi.mock("@processor/auth/saasSupabase", () => ({
  ensureSaasSupabase: vi.fn(),
}));
const wallet = vi.hoisted(() => ({ fetch: vi.fn(), refresh: vi.fn() }));
vi.mock("@processor/api/billing", () => ({
  fetchWallet: wallet.fetch,
  refreshWalletCache: wallet.refresh,
}));

// The SaaS usersBackend lives under src/saas; the portal vitest project resolves
// @editor to proprietary (there's no @saas alias here), so the SaaS impl can only be
// exercised by importing it directly by path.
// oxlint-disable-next-line no-restricted-imports
import { usersBackend } from "../../../editor/saas/portal/usersBackend";
import { relativeTime } from "@processor/api/users";
import { walletQuery } from "@processor/queries/wallet";
import {
  getPortalQueryClient,
  resetPortalQueryClient,
} from "@processor/queryClient";

const server = setupServer(...teamSaasHandlers);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  resetTeamSaasStore();
  wallet.fetch.mockResolvedValue({ teamId: 1, team: { usersInUse: 4 } });
  wallet.refresh.mockReset().mockResolvedValue(undefined);
  resetPortalQueryClient();
});

describe("saas usersBackend — fetchUsers mapping", () => {
  it("includes connected-server usage in the remaining seat calculation", async () => {
    wallet.fetch.mockResolvedValue({ teamId: 1, team: { usersInUse: 9 } });
    const res = await usersBackend.fetchUsers("pro");
    expect(res.summary.seatsUsed).toBe(9);
    expect(res.access).toEqual({ tier: "pro", seatsUsed: 9, seatLimit: 10 });
  });

  it("never pairs the members with an older wallet", async () => {
    const client = getPortalQueryClient();
    client.setQueryData(walletQuery(true).queryKey, {
      teamId: 1,
      team: { usersInUse: 2 },
    });
    const res = await usersBackend.fetchUsers("pro");
    expect(res.summary.seatsUsed).toBe(4);
  });

  it("refuses capacity belonging to a different team", async () => {
    wallet.fetch.mockResolvedValue({ teamId: 2, team: { usersInUse: 0 } });
    await expect(usersBackend.fetchUsers("pro")).rejects.toThrow(
      "Team capacity could not be resolved",
    );
  });

  it("keeps the free allowance finite", async () => {
    server.use(
      http.get("*/api/v1/team/my", () =>
        HttpResponse.json([
          {
            teamId: 1,
            name: "Acme",
            current: true,
            isLeader: true,
            maxSeats: 5,
          },
        ]),
      ),
    );
    const res = await usersBackend.fetchUsers("free");
    expect(res.access.seatLimit).toBe(5);
  });
  it("asks for members, invitations and the wallet at the same time", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const asked: string[] = [];
    server.use(
      http.get("*/api/v1/team/:teamId/members", async () => {
        asked.push("members");
        await held;
        return HttpResponse.json([]);
      }),
      http.get("*/api/v1/team/:teamId/invitations", async () => {
        asked.push("invitations");
        await held;
        return HttpResponse.json([]);
      }),
    );
    wallet.fetch.mockImplementation(async () => {
      asked.push("wallet");
      await held;
      return { teamId: 1, team: { usersInUse: 4 } };
    });

    const users = usersBackend.fetchUsers("pro");
    await vi.waitFor(() =>
      expect(asked.sort()).toEqual(["invitations", "members", "wallet"]),
    );
    release();
    expect((await users).summary.seatsUsed).toBe(4);
  });

  it("maps SaasTeamController members + invitations onto UsersResponse", async () => {
    const res = await usersBackend.fetchUsers("pro");

    // 3 members from the store; leader → team_owner, the rest → member.
    expect(res.members).toHaveLength(3);
    const leader = res.members.find((m) => m.email === "leader@acme.com")!;
    expect(leader.role).toBe("team_owner");
    expect(leader.teamLead).toBe(true);
    // Leader is the viewer on SaaS → self (self-remove disabled) + portal access.
    expect(leader.isSelf).toBe(true);
    expect(leader.canAccessPortal).toBe(true);
    expect(leader.teamId).toBe(1);

    const member = res.members.find((m) => m.email === "priya@acme.com")!;
    expect(member.role).toBe("member");
    expect(member.isSelf).toBeFalsy();
    expect(member.canAccessPortal).toBe(false);
    // Backend numeric id is preserved for the remove call.
    expect(member.id).toBe("2");

    // One pending invitation mapped onto PendingInvitation.
    expect(res.invitations).toHaveLength(1);
    expect(res.invitations![0]).toMatchObject({
      id: 101,
      email: "sam.lee@acme.com",
      invitedBy: "leader@acme.com",
    });
  });

  it("shows each member's last sign-in as self-hosted rows show activity", async () => {
    const recent = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    server.use(
      http.get("/api/v1/team/:teamId/members", () =>
        HttpResponse.json([
          {
            id: 1,
            username: "leader@acme.com",
            email: "leader@acme.com",
            role: "LEADER",
            lastSignInAt: recent,
          },
          {
            id: 2,
            username: "priya@acme.com",
            email: "priya@acme.com",
            role: "MEMBER",
            lastSignInAt: null,
          },
          {
            id: 3,
            username: "marcus@acme.com",
            email: "marcus@acme.com",
            role: "MEMBER",
          },
        ]),
      ),
    );
    const res = await usersBackend.fetchUsers("pro");
    const lastActive = (email: string) =>
      res.members.find((m) => m.email === email)!.lastActive;

    expect(lastActive("leader@acme.com")).toBe(relativeTime(recent));
    expect(lastActive("leader@acme.com")).not.toBe("-");
    // Never signed in, or withheld because the viewer does not lead the team.
    expect(lastActive("priya@acme.com")).toBe("-");
    expect(lastActive("marcus@acme.com")).toBe("-");
  });

  it("derives summary + seats from the resolved team", async () => {
    const res = await usersBackend.fetchUsers("pro");
    expect(res.summary.totalMembers).toBe(3);
    expect(res.summary.pendingInvites).toBe(1);
    // Store seatsUsed = members (3) + pending (1).
    expect(res.summary.seatsUsed).toBe(4);
    expect(res.summary.seatLimit).toBe(10);
    expect(res.access).toEqual({ tier: "pro", seatsUsed: 4, seatLimit: 10 });
    // SaaS always has email; not gated on a self-hosted SMTP config.
    expect(res.mailEnabled).toBe(true);
    expect(res.emailInvitesEnabled).toBe(true);
  });

  it("excludes non-pending invitations", async () => {
    await usersBackend.cancelInvitation(101);
    const res = await usersBackend.fetchUsers("pro");
    expect(res.invitations).toHaveLength(0);
    expect(res.summary.pendingInvites).toBe(0);
  });

  it("drops PENDING invitations whose expiry has already passed", async () => {
    server.use(
      http.get("/api/v1/team/:teamId/invitations", () =>
        HttpResponse.json([
          {
            invitationId: 201,
            teamName: "Acme",
            inviterEmail: "leader@acme.com",
            inviteeEmail: "expired@acme.com",
            invitationToken: "t1",
            status: "PENDING",
            expiresAt: "2000-01-01T00:00:00Z",
          },
          {
            invitationId: 202,
            teamName: "Acme",
            inviterEmail: "leader@acme.com",
            inviteeEmail: "live@acme.com",
            invitationToken: "t2",
            status: "PENDING",
            expiresAt: "2999-01-01T00:00:00Z",
          },
        ]),
      ),
    );
    const res = await usersBackend.fetchUsers("pro");
    expect(res.invitations!.map((i) => i.email)).toEqual(["live@acme.com"]);
    expect(res.summary.pendingInvites).toBe(1);
  });
});

describe("saas usersBackend — teams + auth config", () => {
  it("fetchTeams returns the single resolved team", async () => {
    const teams = await usersBackend.fetchTeams();
    expect(teams).toEqual([
      { id: 1, name: "Acme", userCount: 3, owners: [], isPersonal: false },
    ]);
  });

  it("fetchAuthConfig is static (no direct-create, no OAuth/SAML)", async () => {
    const cfg = await usersBackend.fetchAuthConfig();
    expect(cfg).toEqual({
      canDirectCreate: false,
      hasOauth: false,
      hasSaml: false,
    });
  });
});

describe("saas usersBackend — mutations hit SaasTeamController", () => {
  it("refreshes the wallet snapshot before reloading freed seats", async () => {
    wallet.refresh.mockImplementation(async () => {
      wallet.fetch.mockResolvedValue({ teamId: 1, team: { usersInUse: 3 } });
    });
    expect((await usersBackend.fetchUsers("pro")).summary.seatsUsed).toBe(4);
    await usersBackend.removeMember({
      id: "2",
      teamId: 1,
      name: "Priya",
      email: "priya@acme.com",
      role: "member",
      status: "active",
      lastActive: "-",
    });
    expect(wallet.refresh).toHaveBeenCalledTimes(1);
    expect((await usersBackend.fetchUsers("pro")).summary.seatsUsed).toBe(3);
  });

  it("keeps a successful cancellation when wallet refresh is temporarily unavailable", async () => {
    wallet.refresh.mockRejectedValue(new Error("offline"));
    await expect(usersBackend.cancelInvitation(101)).resolves.toBeUndefined();
    expect(wallet.refresh).toHaveBeenCalledTimes(1);
    expect((await usersBackend.fetchUsers("pro")).invitations).toHaveLength(0);
  });
  it("inviteMember POSTs /invite with teamId+email and shows as pending", async () => {
    let seenBody: unknown = null;
    server.events.on("request:start", async ({ request }) => {
      if (request.method === "POST" && request.url.endsWith("/team/invite")) {
        seenBody = await request.clone().json();
      }
    });
    const result = await usersBackend.inviteMember("new@acme.com", "member");
    expect(result.successCount).toBe(1);
    expect(wallet.refresh).toHaveBeenCalledTimes(1);
    expect(seenBody).toMatchObject({ teamId: 1, email: "new@acme.com" });
    server.events.removeAllListeners();

    const res = await usersBackend.fetchUsers("pro");
    expect(res.invitations!.map((i) => i.email)).toContain("new@acme.com");
  });

  it("renameTeam POSTs /{teamId}/rename and the new name is read back", async () => {
    await usersBackend.renameTeam(1, "Beta");
    const teams = await usersBackend.fetchTeams();
    expect(teams[0].name).toBe("Beta");
  });

  it("removeMember DELETEs the team member and drops them from the roster", async () => {
    const before = await usersBackend.fetchUsers("pro");
    const target = before.members.find((m) => m.email === "priya@acme.com")!;
    await usersBackend.removeMember(target);
    const after = await usersBackend.fetchUsers("pro");
    expect(after.members.map((m) => m.email)).not.toContain("priya@acme.com");
    expect(after.members).toHaveLength(2);
  });

  it("removeMember throws when the member has no team", async () => {
    await expect(
      usersBackend.removeMember({
        id: "9",
        name: "x",
        email: "x@acme.com",
        role: "member",
        status: "active",
        lastActive: "-",
      }),
    ).rejects.toThrow(/no team/i);
  });

  it("cancelInvitation DELETEs the invitation", async () => {
    let seenUrl: string | null = null;
    server.events.on("request:start", ({ request }) => {
      if (
        request.method === "DELETE" &&
        request.url.includes("/invitations/")
      ) {
        seenUrl = request.url;
      }
    });
    await usersBackend.cancelInvitation(101);
    expect(seenUrl).toContain("/api/v1/team/invitations/101");
    expect(wallet.refresh).toHaveBeenCalledTimes(1);
    server.events.removeAllListeners();
  });
});

it("keeps the active shared team after leadership is transferred", async () => {
  server.use(
    http.get("*/api/v1/team/my", () =>
      HttpResponse.json([
        {
          teamId: 71,
          name: "Personal",
          isLeader: true,
          isPersonal: true,
          current: false,
          currentUserId: 99,
        },
        {
          teamId: 72,
          name: "Active shared team",
          isLeader: false,
          isPersonal: false,
          current: true,
          currentUserId: 99,
        },
      ]),
    ),
  );
  const teams = await usersBackend.fetchTeams();
  expect(teams.map((team) => team.id)).toEqual([72]);
});
