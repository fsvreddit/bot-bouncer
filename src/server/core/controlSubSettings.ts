import { context, redis, settings } from "@devvit/web/server";
import { ControlSubSettings, controlSubSettingsSchema } from "@fsvreddit/bot-bouncer-types";
import { CONTROL_SUBREDDIT } from "./constants";
import { addMinutes, subMinutes } from "date-fns";
import json2md from "json2md";
import { sendMessageToWebhook } from "./utility";
import Ajv from "ajv";
import { parseDocument } from "yaml";
import { Octokit } from "octokit";
import { AppSetting } from ".";

const CONTROL_SUB_SETTINGS_CACHE_KEY = "controlSubSettings";
const CONTROL_SUB_SETTINGS_LAST_UPDATED_TIMESTAMP_KEY = "ControlSubSettingsLastUpdated";

export async function getControlSubSettings (): Promise<ControlSubSettings> {
    let cachedSettings: string | undefined;
    if (context.subredditName !== CONTROL_SUBREDDIT) {
        cachedSettings = await redis.get(CONTROL_SUB_SETTINGS_CACHE_KEY);
        if (cachedSettings) {
            return JSON.parse(cachedSettings) as ControlSubSettings;
        }
    }

    cachedSettings = await redis.global.get(CONTROL_SUB_SETTINGS_CACHE_KEY);

    if (!cachedSettings) {
        throw new Error("Control sub settings not found in global redis");
    }

    if (context.subredditName !== CONTROL_SUBREDDIT) {
        await redis.set(CONTROL_SUB_SETTINGS_CACHE_KEY, cachedSettings, { expiration: addMinutes(new Date(), 15) });
        console.log("Control sub settings refreshed for client subreddit");
    }

    return JSON.parse(cachedSettings) as ControlSubSettings;
}

async function reportControlSubValidationError (username: string | undefined, message: string) {
    const controlSubSettings = await getControlSubSettings();
    if (controlSubSettings.monitoringWebhook) {
        const discordMessageBody: json2md.DataObject[] = [
            { p: `There is an issue with the control sub settings on r/${CONTROL_SUBREDDIT} as edited by ${username}:` },
            { blockquote: message },
            { p: `Please correct this issue as soon as possible. The settings can be found [here](<https://www.reddit.com/r/${CONTROL_SUBREDDIT}/wiki/control-sub-settings>).` },
        ];
        await sendMessageToWebhook(controlSubSettings.monitoringWebhook, json2md(discordMessageBody));
    }
}

function parseJsonFromYaml (content: string): ControlSubSettings {
    const parsed = parseDocument(content);
    return parsed.toJSON() as ControlSubSettings;
}

export async function validateControlSubConfigChange () {
    if (context.subredditName !== CONTROL_SUBREDDIT) {
        throw new Error("validateControlSubConfigChange can only be called in the control subreddit");
    }

    const lastCommitHashKey = "LastControlSubSettingsCommitHash";
    const lastHash = await redis.get(lastCommitHashKey);

    const githubApiKey = await settings.get<string>(AppSetting.GithubToken);
    if (!githubApiKey) {
        console.error("Evaluator Variables: Github API key is not set.");
        return;
    }

    const octokit = new Octokit({
        auth: githubApiKey,
    });

    const result = await octokit.rest.repos.listCommits({
        owner: "fsvreddit",
        repo: "bot-bouncer-config",
        path: "config/control-sub-settings.yaml",
        since: subMinutes(new Date(), 5).toISOString(),
    });

    if (result.data.length === 0) {
        return;
    }

    const latestCommit = result.data[0];
    if (!latestCommit || latestCommit.sha === lastHash) {
        return;
    }

    const commitDetails = { sha: latestCommit.sha, author: latestCommit.commit.author?.name, date: latestCommit.commit.author?.date };

    const fetchResult = await octokit.rest.repos.getContent({
        owner: "fsvreddit",
        repo: "bot-bouncer-config",
        path: "config/control-sub-settings.yaml",
        mediaType: {
            format: "raw",
        },
    });

    // eslint-disable-next-line @typescript-eslint/no-unsafe-never
    const appealData = typeof fetchResult.data === "string" ? fetchResult.data as string : undefined;
    if (!appealData) {
        console.error("Failed to fetch control sub settings data.");
        return;
    }

    if (!appealData) {
        return;
    }

    let json: ControlSubSettings | undefined;
    try {
        json = parseJsonFromYaml(appealData);
    } catch {
        await reportControlSubValidationError(commitDetails.author, "Invalid YAML in control sub settings");
        return;
    }

    const ajv = new Ajv();
    const validate = ajv.compile(controlSubSettingsSchema);
    if (!validate(json)) {
        await reportControlSubValidationError(commitDetails.author, `Control sub settings are invalid: ${ajv.errorsText(validate.errors)}`);
        return;
    }

    await redis.set(lastCommitHashKey, commitDetails.sha);
    await redis.global.set(CONTROL_SUB_SETTINGS_CACHE_KEY, JSON.stringify(json));
    await redis.set(CONTROL_SUB_SETTINGS_LAST_UPDATED_TIMESTAMP_KEY, new Date().getTime().toString());
    console.log("Control sub settings validated successfully");
}

export async function getControlSubSettingsLastUpdatedTimestamp () {
    const timestamp = await redis.get(CONTROL_SUB_SETTINGS_LAST_UPDATED_TIMESTAMP_KEY);
    return timestamp ? parseInt(timestamp, 10) : undefined;
}
