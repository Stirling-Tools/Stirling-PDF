// @vitest-environment jsdom
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CapacityStage } from "@editor/components/shared/stripeCheckout/stages/CapacityStage";
import { PlanSelectionStage } from "@editor/components/shared/stripeCheckout/stages/PlanSelectionStage";
import type { PlanTier } from "@editor/services/licenseService";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string, values?: Record<string, unknown>) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_, key) => String(values?.[key])),
  }),
}));

it("preserves fractional seat prices in the period picker and renewal amount", () => {
  const monthly: PlanTier = {
    id: "selfhosted:team:monthly:v2",
    lookupKey: "selfhosted:team:monthly:v2",
    name: "Team",
    price: 1.39,
    currency: "CAD",
    period: "/month",
    userBlockSize: 1,
    features: [],
    highlights: [],
  };
  render(
    <MantineProvider>
      <CapacityStage
        selectedPlan={monthly}
        serverQuantity={7}
        setServerQuantity={() => {}}
        onContinue={() => {}}
        capacity={{
          freeUsers: 5,
          purchasedUsers: 0,
          userBlockSize: 1,
          interval: null,
          maxQuantity: 999999,
        }}
        periodPicker={
          <PlanSelectionStage
            compact
            minimumSeats={1}
            savings={null}
            onSelectPlan={() => {}}
            planGroup={{
              tier: "server",
              name: "Team",
              features: [],
              highlights: [],
              monthly,
              yearly: null,
            }}
          />
        }
      />
    </MantineProvider>,
  );
  expect(screen.getAllByText("CAD1.39/user/month")).toHaveLength(2);
  expect(screen.getByText(/Renews at CAD9.73\/mo/)).toBeInTheDocument();
});
it("offers 100, 250 and 500 users as per-user presets", () => {
  render(
    <MantineProvider>
      <CapacityStage
        selectedPlan={{
          id: "team",
          lookupKey: "selfhosted:team:monthly:v2",
          name: "Team",
          price: 1,
          currency: "$",
          period: "/month",
          userBlockSize: 1,
          features: [],
          highlights: [],
        }}
        serverQuantity={95}
        setServerQuantity={() => {}}
        onContinue={() => {}}
        capacity={{
          freeUsers: 5,
          purchasedUsers: 0,
          userBlockSize: 1,
          interval: null,
          maxQuantity: 999999,
        }}
      />
    </MantineProvider>,
  );
  const pills = document.querySelectorAll(".team-capacity__pill");
  expect(Array.from(pills, (pill) => pill.textContent)).toEqual([
    "100",
    "250",
    "500",
    "Custom",
  ]);
  expect(screen.getByRole("button", { name: "100" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("allows a reduction at renewal even when current usage exceeds the future allowance", () => {
  render(
    <MantineProvider>
      <CapacityStage
        selectedPlan={null}
        serverQuantity={1}
        setServerQuantity={() => {}}
        currentUsers={240}
        currentLimit={300}
        onContinue={() => {}}
      />
    </MantineProvider>,
  );
  expect(screen.getByRole("button", { name: "100" })).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Review change in Stripe" }),
  ).toBeEnabled();
});

it.each([
  [0, 12, 7],
  [100, 112, 107],
  [100, 85, 80],
])(
  "prices the full paid seat total when an existing block is converted",
  async (purchasedUsers, total, paid) => {
    const user = userEvent.setup();
    const onContinue = vi.fn();
    const selectedPlan: PlanTier = {
      id: "selfhosted:team:monthly:v2",
      lookupKey: "selfhosted:team:monthly:v2",
      name: "Team",
      price: 1,
      currency: "$",
      period: "month",
      userBlockSize: 1,
      features: [],
      highlights: [],
    };
    function Picker() {
      const [quantity, setQuantity] = useState(95);
      return (
        <CapacityStage
          selectedPlan={selectedPlan}
          serverQuantity={quantity}
          setServerQuantity={setQuantity}
          capacity={{
            freeUsers: 5,
            purchasedUsers,
            userBlockSize: purchasedUsers ? 100 : 1,
            interval: purchasedUsers ? "month" : null,
            maxQuantity: 999999,
          }}
          currentLimit={purchasedUsers ? purchasedUsers + 5 : null}
          onContinue={() => onContinue(quantity)}
        />
      );
    }
    render(
      <MantineProvider>
        <Picker />
      </MantineProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Custom" }));
    const input = screen.getByRole("textbox", { name: "Number of users" });
    await user.clear(input);
    await user.type(input, String(total));
    expect(input).toHaveValue(String(total));
    expect(document.querySelector(".team-capacity__covered")).toHaveTextContent(
      String(total),
    );
    expect(screen.getByText(`$${paid}.00`)).toBeInTheDocument();
    expect(screen.queryByText(/Rounds up/)).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: purchasedUsers
          ? "Review change in Stripe"
          : "Continue to payment",
      }),
    );
    expect(onContinue).toHaveBeenCalledWith(paid);
  },
);

it("shows the new recurring total without inventing the adjustment charge", () => {
  render(
    <MantineProvider>
      <CapacityStage
        selectedPlan={null}
        serverQuantity={3}
        setServerQuantity={() => {}}
        currentUsers={40}
        currentLimit={300}
        onContinue={() => {}}
      />
    </MantineProvider>,
  );
  expect(screen.getByText("New plan total")).toBeInTheDocument();
  expect(screen.queryByText("Due today")).not.toBeInTheDocument();
  expect(
    screen.getByText(
      /Review charges and prorations in Stripe before confirming/,
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Review change in Stripe" }),
  ).toBeEnabled();
});
it("keeps payment language for a first purchase", () => {
  render(
    <MantineProvider>
      <CapacityStage
        selectedPlan={null}
        serverQuantity={1}
        setServerQuantity={() => {}}
        onContinue={() => {}}
      />
    </MantineProvider>,
  );
  expect(screen.getByText("Estimated total")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Continue to payment" }),
  ).toBeEnabled();
});

it("lets a custom user count be typed without replacing it with rounded blocks", async () => {
  const user = userEvent.setup();
  function Picker() {
    const [quantity, setQuantity] = useState(1);
    return (
      <CapacityStage
        selectedPlan={null}
        serverQuantity={quantity}
        setServerQuantity={setQuantity}
        currentUsers={240}
        onContinue={() => {}}
      />
    );
  }
  render(
    <MantineProvider>
      <Picker />
    </MantineProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Custom" }));
  const input = screen.getByRole("textbox", { name: "Number of users" });
  await user.clear(input);
  expect(
    screen.getByRole("button", { name: "Continue to payment" }),
  ).toBeDisabled();
  await user.type(input, "245");
  expect(input).toHaveValue("245");
  expect(
    screen.getByRole("button", { name: "Continue to payment" }),
  ).toBeEnabled();
});

it.each([
  [undefined, false],
  [{ users: 5, limit: 5 }, false],
  [{ users: 7, limit: 5 }, true],
])(
  "only explains blocked admissions above the supplied allowance",
  (capacityNotice, shown) => {
    render(
      <MantineProvider>
        <CapacityStage
          selectedPlan={null}
          serverQuantity={1}
          setServerQuantity={() => {}}
          onContinue={() => {}}
          capacityNotice={capacityNotice}
        />
      </MantineProvider>,
    );
    expect(
      !!screen.queryByText("Your server has more users than your plan covers"),
    ).toBe(shown);
    expect(!!screen.queryByText(/Existing accounts stay in place/)).toBe(shown);
  },
);

function CustomPicker({ onContactSales }: { onContactSales?: () => void }) {
  const [quantity, setQuantity] = useState(1);
  return (
    <CapacityStage
      selectedPlan={null}
      serverQuantity={quantity}
      setServerQuantity={setQuantity}
      onContinue={() => {}}
      onContactSales={onContactSales}
    />
  );
}

it("turns Custom into a focused input in place of the button", async () => {
  const user = userEvent.setup();
  render(
    <MantineProvider>
      <CustomPicker />
    </MantineProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Custom" }));
  expect(screen.queryByRole("button", { name: "Custom" })).toBeNull();
  const input = screen.getByRole("textbox", { name: "Number of users" });
  expect(input).toHaveFocus();
  await user.clear(input);
  await user.type(input, "250");
  expect(screen.getByText(/Rounds up to/)).toBeInTheDocument();
  expect(document.querySelector(".team-capacity__covered")).toHaveTextContent(
    "300",
  );
});

it("asks for a number when the custom entry is empty, without pointing to Enterprise", async () => {
  const user = userEvent.setup();
  render(
    <MantineProvider>
      <CustomPicker onContactSales={() => {}} />
    </MantineProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Custom" }));
  await user.clear(screen.getByRole("textbox", { name: "Number of users" }));
  expect(screen.getByText("Enter a number of users.")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /talk to us about Enterprise/ }),
  ).toBeNull();
});

it("points a buyer above the self-serve maximum to Enterprise", async () => {
  const user = userEvent.setup();
  const onContactSales = vi.fn();
  render(
    <MantineProvider>
      <CustomPicker onContactSales={onContactSales} />
    </MantineProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Custom" }));
  const input = screen.getByRole("textbox", { name: "Number of users" });
  await user.clear(input);
  await user.type(input, "900");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(
    screen.getByRole("button", { name: "Continue to payment" }),
  ).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: /talk to us about Enterprise/ }),
  );
  expect(onContactSales).toHaveBeenCalledTimes(1);
});

it("requires a changed quantity before converting an existing block", () => {
  render(
    <MantineProvider>
      <CapacityStage
        selectedPlan={{
          id: "team",
          lookupKey: "selfhosted:team:monthly:v2",
          name: "Team",
          price: 1,
          currency: "$",
          period: "/month",
          userBlockSize: 1,
          features: [],
          highlights: [],
        }}
        serverQuantity={100}
        setServerQuantity={() => {}}
        onContinue={() => {}}
        currentLimit={105}
        capacity={{
          freeUsers: 5,
          purchasedUsers: 100,
          userBlockSize: 100,
          interval: "month",
          maxQuantity: 999999,
        }}
      />
    </MantineProvider>,
  );
  expect(
    screen.getByRole("button", { name: "Review change in Stripe" }),
  ).toBeDisabled();
  expect(
    screen.getByText(
      /Confirming switches your subscription to per-user pricing/,
    ),
  ).toBeInTheDocument();
  expect(document.querySelector(".team-capacity__covered")).toHaveTextContent(
    "105",
  );
});
