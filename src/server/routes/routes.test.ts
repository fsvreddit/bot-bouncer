import { assert, test } from "vitest";
import { routes } from "./routes";
import devvitConfig from "../../../devvit.json";
import { AppConfig } from "@devvit/shared-types/schemas/config-file.v1.js";
import { validateRouteConfig } from "devvit-routes-helper";

test("Routes validate successfully", () => {
    assert.deepStrictEqual(validateRouteConfig(routes, devvitConfig as unknown as AppConfig), []);
});
