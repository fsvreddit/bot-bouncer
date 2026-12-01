import { vi } from "vitest";

vi.hoisted(() => {
    // @ts-expect-error config stub for tests
    globalThis.devvit = { config: {} };
});

vi.mock("@devvit/web/server", () => ({
    context: {
        subredditId: "t5_test",
        subredditName: "BotBouncer",
    },
    redis: {},
}));

vi.mock("@fsvreddit/fsv-devvit-web-helpers", () => ({
    getExtendedDevvit: vi.fn(),
    handleUpgradeNotifier: vi.fn(),
    hasEventBeenHandled: vi.fn(),
}));

import { assert, test } from "vitest";
import { routes } from "./routes";
import devvitConfig from "../../../devvit.json";
import { AppConfig } from "@devvit/shared-types/schemas/config-file.v1.js";
import { validateRouteConfig } from "devvit-routes-helper";

test("Routes validate successfully", () => {
    assert.deepStrictEqual(validateRouteConfig(routes, devvitConfig as unknown as AppConfig), []);
});
