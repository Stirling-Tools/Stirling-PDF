import { expect, it } from "vitest";
import { companySsoLinkConnection } from "@editor/utils/companySsoLink";

const ID = "0b7e2f5c-6a1d-4c3e-9f80-1234567890ab";

it("reads the connection from a company sign-in link", () => {
  expect(
    companySsoLinkConnection(
      ` https://stirling.com/app/company-sso?connection=${ID.toUpperCase()} `,
    ),
  ).toBe(ID);
});

it.each([
  "user@example.org",
  ID,
  `https://stirling.com/login?connection=${ID}`,
  "https://stirling.com/company-sso?connection=acme",
])("does not mistake %s for a link", (value) => {
  expect(companySsoLinkConnection(value)).toBeNull();
});
