import { vi, expect, test } from "vitest";

vi.hoisted(() => {
    // @ts-expect-error config stub for tests
    globalThis.devvit = { config: {} };
});

import { FLAIR_MAPPINGS, PostFlairTemplate } from "./constants.js";
import { UserStatus, UserFlag } from "@fsvreddit/bot-bouncer-types";

test("All flair templates match regex", () => {
    const flairTemplateRegex = /^[0-9a-z]{8}(?:-[0-9a-z]{4}){4}[0-9a-z]{8}$/;
    const expected: string[] = [];
    const actual = Object.entries(PostFlairTemplate)
        .map(([key, value]) => ({ key, value }))
        .filter(item => !flairTemplateRegex.test(item.value))
        .map(item => item.key);

    expect(actual).toEqual(expected);
});

test("All statuses have a corresponding flair template", () => {
    const flairTemplateNames = Object.keys(PostFlairTemplate);
    const statusNames = Object.keys(UserStatus);
    expect(flairTemplateNames).toEqual(statusNames);
});

test("All user flags have a valid flair mapping", () => {
    const allFlags = Object.values(UserFlag);
    const mappedFlags = FLAIR_MAPPINGS.map(mapping => mapping.flagToSet);

    expect(mappedFlags).toEqual(expect.arrayContaining(allFlags));
});
