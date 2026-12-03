import { AppError } from "@sellbridge/shared/errors";
import { describe, expect, it, vi } from "vitest";
import { createSignedOutRecheck } from "./signed-out-recheck";

vi.mock("@/lib/report-route-error", () => ({
  reportRouteError: vi.fn<() => Promise<string | null>>(async () => null),
}));

function signedOut(): AppError {
  return new AppError("UNAUTHORIZED", "Você precisa estar autenticado");
}

function setup() {
  let clock = 1_000_000;
  const recheckSession = vi.fn<() => Promise<void>>(async () => {});
  const onError = createSignedOutRecheck({ recheckSession, now: () => clock });
  return {
    onError,
    recheckSession,
    advance: (milliseconds: number) => {
      clock += milliseconds;
    },
  };
}

describe("createSignedOutRecheck", () => {
  it("asks for the session once when every card of the screen is refused together", () => {
    const { onError, recheckSession } = setup();

    for (let card = 0; card < 7; card += 1) {
      onError(signedOut());
    }

    expect(recheckSession).toHaveBeenCalledTimes(1);
  });

  it("leaves errors other than a signed-out refusal to the screen", () => {
    const { onError, recheckSession } = setup();

    onError(new AppError("FORBIDDEN", "Sem permissão"));
    onError(new TypeError("Failed to fetch"));

    expect(recheckSession).not.toHaveBeenCalled();
  });

  it("asks again for a refusal that comes after the pause", () => {
    const { onError, recheckSession, advance } = setup();

    onError(signedOut());
    advance(31_000);
    onError(signedOut());

    expect(recheckSession).toHaveBeenCalledTimes(2);
  });
});
