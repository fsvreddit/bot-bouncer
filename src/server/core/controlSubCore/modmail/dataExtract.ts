/* eslint-disable @stylistic/quote-props */
import { context, reddit, redis, scheduler, TaskRequest, UserSocialLink, WikiPage } from "@devvit/web/server";
import { UserFlag, UserStatus } from "@fsvreddit/bot-bouncer-types";
import { hasEventBeenHandled } from "@fsvreddit/fsv-devvit-web-helpers";
import { ALL_POTENTIAL_USER_PREFIXES, BIO_TEXT_STORE, ControlSubredditJob, DISPLAY_NAME_STORE, expireKeyAt, getAccountInitialEvaluationResultsMulti, getDataStoreFiltered, hMGetAsRecord, ModmailMessage, normaliseHitReason, setCleanupForUser, SOCIAL_LINKS_STORE, UserDetails } from "../..";
import Ajv, { JSONSchemaType } from "ajv";
import json2md from "json2md";
import { addHours, addMinutes, addSeconds, format, subDays } from "date-fns";
import pluralize from "pluralize";
import { DataExtractJobData } from "../../../tasks";
import { chunk, fromPairs } from "lodash-es";
import { parseDocument } from "yaml";

interface ModmailDataExtract {
    status?: UserStatus[];
    submitter?: string[];
    operator?: string;
    usernameRegex?: string;
    bioRegex?: string;
    displayNameRegex?: string;
    socialLinkStartsWith?: string;
    socialLinkUrlRegex?: string;
    socialLinkTitleRegex?: string;
    evaluator?: string;
    hitReason?: string;
    hitReasonRegex?: string;
    hitDetail?: string;
    hitDetailRegex?: string;
    flags?: UserFlag[];
    "~flags"?: UserFlag[];
    since?: string;
    until?: string;
    recheck?: boolean;
    omitUserDetails?: boolean;
}

const dateRegex = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/;

const schema: JSONSchemaType<ModmailDataExtract> = {
    type: "object",
    properties: {
        status: {
            type: "array",
            items: { type: "string", enum: [...Object.values(UserStatus), "declined"] },
            nullable: true,
        },
        submitter: { type: "array", items: { type: "string" }, nullable: true },
        operator: { type: "string", nullable: true },
        usernameRegex: { type: "string", nullable: true },
        bioRegex: { type: "string", nullable: true },
        displayNameRegex: { type: "string", nullable: true },
        socialLinkStartsWith: { type: "string", nullable: true },
        socialLinkUrlRegex: { type: "string", nullable: true },
        socialLinkTitleRegex: { type: "string", nullable: true },
        evaluator: { type: "string", nullable: true },
        hitReason: { type: "string", nullable: true },
        hitReasonRegex: { type: "string", nullable: true },
        hitDetail: { type: "string", nullable: true },
        hitDetailRegex: { type: "string", nullable: true },
        flags: {
            type: "array",
            items: { type: "string", enum: Object.values(UserFlag) },
            nullable: true,
        },
        "~flags": {
            type: "array",
            items: { type: "string", enum: Object.values(UserFlag) },
            nullable: true,
        },
        since: { type: "string", nullable: true, pattern: dateRegex.source },
        until: { type: "string", nullable: true, pattern: dateRegex.source },
        recheck: { type: "boolean", nullable: true },
        omitUserDetails: { type: "boolean", nullable: true },
    },
    additionalProperties: false,
};

type UserDetailsWithBioAndSocialLinks = UserDetails & { bioText?: string; displayName?: string; socialLinks?: string };

function getExtractTempStoreKey (extractId: string) {
    return `ModmailDataExtract~${extractId}`;
}

function getExtractTempQueueKey (extractId: string) {
    return `ModmailDataExtractQueue~${extractId}`;
}

function getExtractDefinitionKey (extractId: string) {
    return `ModmailDataExtractDefinition~${extractId}`;
}

function getExtractDataFromJson (json: string): ModmailDataExtract | undefined {
    try {
        return JSON.parse(json) as ModmailDataExtract;
    } catch (error) {
        console.error("Error parsing JSON:", error);
        return undefined;
    }
}

function getExtractDataFromYaml (yaml: string): ModmailDataExtract | undefined {
    try {
        return parseDocument(yaml).toJSON() as ModmailDataExtract;
    } catch (error) {
        console.error("Error parsing YAML:", error);
        return undefined;
    }
}

export async function dataExtract (message: ModmailMessage, conversationId: string) {
    if (!message.bodyMarkdown.startsWith("!extract ") && !message.bodyMarkdown.startsWith("!extract\n")) {
        return;
    }

    console.log("Data Extract: Starting extract process.");

    const requestData = message.bodyMarkdown.slice(9).trim();

    let request: ModmailDataExtract | undefined;
    if (requestData.startsWith("{")) {
        request = getExtractDataFromJson(requestData);
    } else {
        request = getExtractDataFromYaml(requestData);
    }

    if (!request) {
        await reddit.modMail.reply({
            conversationId,
            body: "Invalid request data.",
            isInternal: true,
        });
        return;
    }

    const ajv = new Ajv({ coerceTypes: "array" });
    const validate = ajv.compile(schema);

    if (!validate(request)) {
        await reddit.modMail.reply({
            conversationId,
            body: json2md([
                { p: "Invalid request" },
                { blockquote: ajv.errorsText(validate.errors) },
            ]),
            isInternal: true,
        });
        return;
    }

    const atLeastOneRequiredFields = ["status", "submitter", "usernameRegex", "since", "flags"];
    if (!atLeastOneRequiredFields.some(field => field in request)) {
        await reddit.modMail.reply({
            conversationId,
            body: `Request is empty. Please provide at least one of the following fields: ${atLeastOneRequiredFields.map(field => `\`${field}\``).join(", ")}. \`bioRegex\` cannot be used on its own.`,
            isInternal: true,
        });
        return;
    }

    if (request.usernameRegex) {
        try {
            new RegExp(request.usernameRegex);
        } catch {
            await reddit.modMail.reply({
                conversationId,
                body: "Invalid regex provided for `usernameRegex`.",
                isInternal: true,
            });
            return;
        }
    }

    if (request.bioRegex) {
        try {
            new RegExp(request.bioRegex, "u");
        } catch {
            await reddit.modMail.reply({
                conversationId,
                body: "Invalid regex provided for `bioRegex`.",
                isInternal: true,
            });
            return;
        }
    }

    if (request.displayNameRegex) {
        try {
            new RegExp(request.displayNameRegex, "u");
        } catch {
            await reddit.modMail.reply({
                conversationId,
                body: "Invalid regex provided for `displayNameRegex`.",
                isInternal: true,
            });
            return;
        }
    }

    if (request.hitReasonRegex) {
        try {
            new RegExp(request.hitReasonRegex, "u");
        } catch {
            await reddit.modMail.reply({
                conversationId,
                body: "Invalid regex provided for `hitReasonRegex`.",
                isInternal: true,
            });
            return;
        }
    }

    if (request.hitDetailRegex) {
        try {
            new RegExp(request.hitDetailRegex, "u");
        } catch {
            await reddit.modMail.reply({
                conversationId,
                body: "Invalid regex provided for `hitDetailRegex`.",
                isInternal: true,
            });
            return;
        }
    }

    const extractId = crypto.randomUUID();

    console.log("Data Extract: Queuing data extract continuation job.");

    await scheduler.runJob<DataExtractJobData>({
        name: ControlSubredditJob.StartDataExtract,
        runAt: addSeconds(new Date(), 2),
        data: {
            extractId,
            conversationId,
            request: JSON.stringify(request),
            jobGuid: crypto.randomUUID(),
        },
    });
}

export async function startDataExtract (event: TaskRequest<DataExtractJobData>) {
    const prefixes = event.data.prefixes ?? ALL_POTENTIAL_USER_PREFIXES;
    const request = JSON.parse(event.data.request) as ModmailDataExtract;

    const runLimit = addSeconds(new Date(), 15);

    let usernameRegex: RegExp | undefined;
    if (request.usernameRegex) {
        usernameRegex = new RegExp(request.usernameRegex);
    }

    console.log(`Data Extract: Starting data extract for ${prefixes.length} prefixes.`);
    let prefixesProcessed = 0;

    while (prefixes.length > 0 && new Date() < runLimit) {
        const prefix = prefixes.shift();
        if (!prefix) {
            continue;
        }

        const dataForPrefix = await getDataStoreFiltered(prefix, {
            since: request.since ? new Date(request.since) : undefined,
            statuses: request.status,
            submitter: request.submitter,
            usernameRegex,
        });

        const filteredData = Object.entries(dataForPrefix)
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            .map(([username, data]) => ({ username, data: data as UserDetailsWithBioAndSocialLinks }))
            .filter((entry) => {
                if (request.submitter && !request.submitter.includes(entry.data.submitter ?? "")) {
                    return false;
                }

                if (request.operator && entry.data.operator !== request.operator) {
                    return false;
                }

                if (usernameRegex) {
                    if (!usernameRegex.test(entry.username)) {
                        return false;
                    }
                }

                if (request.flags) {
                    if (!entry.data.flags || !request.flags.every(flag => entry.data.flags?.includes(flag))) {
                        return false;
                    }
                }

                if (request["~flags"]) {
                    if (request["~flags"].some(flag => entry.data.flags?.includes(flag))) {
                        return false;
                    }
                }

                if (request.until && entry.data.reportedAt) {
                    const untilDate = new Date(request.until);
                    if (new Date(entry.data.reportedAt) >= untilDate) {
                        return false;
                    }
                }

                return true; // Keep the entry if it passes all filters
            });

        await Promise.all(chunk(filteredData, 10000).map(async (dataChunk) => {
            const dataToStore = fromPairs(dataChunk.map(entry => [entry.username, JSON.stringify(entry.data)]));
            await redis.hSet(getExtractTempStoreKey(event.data.extractId), dataToStore);
            await redis.zAdd(getExtractTempQueueKey(event.data.extractId), ...dataChunk.map(entry => ({ score: 0, member: entry.username })));
        }));

        await expireKeyAt(getExtractTempStoreKey(event.data.extractId), addHours(new Date(), 1));
        await expireKeyAt(getExtractTempQueueKey(event.data.extractId), addHours(new Date(), 1));

        prefixesProcessed++;
    }

    console.log(`Data Extract: Processed ${prefixesProcessed} prefixes, ${prefixes.length} remaining.`);

    if (prefixes.length > 0) {
        await scheduler.runJob<DataExtractJobData>({
            name: ControlSubredditJob.StartDataExtract,
            runAt: addSeconds(new Date(), 1),
            data: {
                ...event.data,
                jobGuid: crypto.randomUUID(),
                prefixes,
            },
        });

        return;
    }

    console.log("Data Extract: All prefixes processed, continuing with additional filtering if necessary.");

    const countEntriesInTempStore = await redis.hLen(getExtractTempStoreKey(event.data.extractId));

    await scheduler.runJob<DataExtractJobData>({
        name: ControlSubredditJob.ContinueDataExtract,
        runAt: addSeconds(new Date(), 1),
        data: {
            ...event.data,
            jobGuid: crypto.randomUUID(),
        },
    });

    let complicatedExtract = false;
    if (request.bioRegex || request.displayNameRegex || request.socialLinkStartsWith || request.socialLinkTitleRegex || request.socialLinkUrlRegex || request.evaluator || request.hitReason || request.hitReasonRegex || request.hitDetail || request.hitDetailRegex) {
        complicatedExtract = true;
    }

    if (complicatedExtract && countEntriesInTempStore > 5000) {
        await reddit.modMail.reply({
            conversationId: event.data.conversationId,
            body: `This data extract uses filters that require additional processing. ${countEntriesInTempStore.toLocaleString()} users match the initial "simple" criteria, which means that the extract will take some time to process. Please wait for a follow-up message once the extract is complete.`,
            isInternal: true,
        });
    }
}

const IN_PROGRESS_EXTRACTS_KEY = "ModmailDataExtractsInProgress";

export async function continueDataExtract (event: TaskRequest<DataExtractJobData>) {
    const extractId = event.data.extractId;
    const conversationId = event.data.conversationId;
    const request = JSON.parse(event.data.request) as ModmailDataExtract;

    await redis.set(getExtractDefinitionKey(extractId), JSON.stringify(event.data), { expiration: addHours(new Date(), 1) });

    await redis.zAdd(IN_PROGRESS_EXTRACTS_KEY, { member: extractId, score: addMinutes(new Date(), 3).getTime() });

    if (await hasEventBeenHandled(`job:${event.data.jobGuid}`, { expiration: addMinutes(new Date(), 5) })) {
        console.warn(`Data Extract: Job with guid ${event.data.jobGuid} has already been handled, skipping.`);
        return;
    }

    if (!request.bioRegex && !request.displayNameRegex && !request.socialLinkStartsWith && !request.evaluator && !request.hitReason && !request.hitReasonRegex && !request.socialLinkUrlRegex && !request.socialLinkTitleRegex && !request.hitDetail && !request.hitDetailRegex) {
        await redis.zRem(IN_PROGRESS_EXTRACTS_KEY, [extractId]);
        await createDataExtract(extractId, request, conversationId);
        return;
    }

    const entriesToRemove = new Set<string>();
    const entriesToRewrite = new Set<string>();
    const batchSize = 5000;
    const processingQueueData = await redis.zRange(getExtractTempQueueKey(extractId), 0, batchSize - 1);
    const processingQueue = processingQueueData.map(entry => entry.member);

    if (processingQueue.length === 0) {
        console.log("Data Extract: No more entries to process, finalizing extract.");
        await redis.zRem(IN_PROGRESS_EXTRACTS_KEY, [extractId]);
        await createDataExtract(extractId, request, conversationId);
        return;
    }

    const rawData = await hMGetAsRecord(redis, getExtractTempStoreKey(extractId), processingQueue);
    const dataMapped = Object.entries(rawData)
        .map(([username, data]) => ({ username, data: JSON.parse(data) as UserDetailsWithBioAndSocialLinks }));

    const data = fromPairs(dataMapped.map(entry => [entry.username, entry.data]));

    console.log(`Data Extract: Processing batch of ${processingQueue.length} entries, extract ID ${extractId}`);

    if (request.bioRegex) {
        const regex = new RegExp(request.bioRegex, "u");
        const bioTexts = await hMGetAsRecord(redis, BIO_TEXT_STORE, processingQueue);

        for (const username of processingQueue) {
            if (bioTexts[username] && regex.test(bioTexts[username])) {
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                data[username]!.bioText = bioTexts[username];
                entriesToRewrite.add(username);
            } else {
                entriesToRemove.add(username);
            }
        }
    }

    if (request.displayNameRegex) {
        const regex = new RegExp(request.displayNameRegex, "u");
        const displayNames = await hMGetAsRecord(redis, DISPLAY_NAME_STORE, processingQueue);
        for (const username of processingQueue) {
            if (displayNames[username] && regex.test(displayNames[username])) {
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                data[username]!.displayName = displayNames[username];
                entriesToRewrite.add(username);
            } else {
                entriesToRemove.add(username);
            }
        }
    }

    if (request.socialLinkStartsWith || request.socialLinkUrlRegex || request.socialLinkTitleRegex) {
        const socialLinks = await hMGetAsRecord(redis, SOCIAL_LINKS_STORE, processingQueue);

        const socialLinkPrefix = request.socialLinkStartsWith?.toLowerCase();
        const socialLinkUrlRegex = request.socialLinkUrlRegex ? new RegExp(request.socialLinkUrlRegex, "u") : undefined;
        const socialLinkTitleRegex = request.socialLinkTitleRegex ? new RegExp(request.socialLinkTitleRegex, "u") : undefined;

        for (const username of processingQueue) {
            const userSocialLinks = socialLinks[username];
            if (userSocialLinks) {
                const link = JSON.parse(userSocialLinks) as UserSocialLink[];
                const matchingLink = link.find((l) => {
                    if (socialLinkPrefix && !l.outboundUrl.startsWith(socialLinkPrefix)) {
                        return false;
                    }
                    if (socialLinkUrlRegex && !l.outboundUrl.match(socialLinkUrlRegex)) {
                        return false;
                    }
                    if (socialLinkTitleRegex && !l.title.match(socialLinkTitleRegex)) {
                        return false;
                    }
                    return true;
                });
                if (matchingLink) {
                    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                    data[username]!.socialLinks = matchingLink.outboundUrl;
                    entriesToRewrite.add(username);
                } else {
                    entriesToRemove.add(username);
                }
            } else {
                entriesToRemove.add(username);
            }
        }
    }

    if (request.evaluator || request.hitReason || request.hitReasonRegex || request.hitDetail || request.hitDetailRegex) {
        const evaluationResults = await getAccountInitialEvaluationResultsMulti(processingQueue);
        for (const username of processingQueue) {
            const results = evaluationResults[username];
            if (!results || results.length === 0) {
                entriesToRemove.add(username);
                continue;
            }

            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            if (request.evaluator && !results.some(result => result.botName.toLowerCase().includes(request.evaluator!.toLowerCase()))) {
                entriesToRemove.add(username);
                continue;
            }

            if (request.hitReason && !results.some((result) => {
                if (!result.hitReason) {
                    return false;
                }

                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                return normaliseHitReason(result.hitReason).reason.toLowerCase().includes(request.hitReason!.toLowerCase());
            })) {
                entriesToRemove.add(username);
                continue;
            }

            if (request.hitReasonRegex && !results.some((result) => {
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                const regex = new RegExp(request.hitReasonRegex!, "u");
                if (!result.hitReason) {
                    return false;
                }

                return regex.test(normaliseHitReason(result.hitReason).reason);
            })) {
                entriesToRemove.add(username);
                continue;
            }

            if (request.hitDetail && !results.some((result) => {
                if (!result.hitReason || typeof result.hitReason === "string") {
                    return false;
                }

                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                return result.hitReason.details.some(detail => detail.value.toLowerCase().includes(request.hitDetail!.toLowerCase()));
            })) {
                entriesToRemove.add(username);
                continue;
            }

            if (request.hitDetailRegex && !results.some((result) => {
                if (!result.hitReason || typeof result.hitReason === "string") {
                    return false;
                }

                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                const regex = new RegExp(request.hitDetailRegex!, "u");
                return result.hitReason.details.some(detail => regex.test(detail.value));
            })) {
                entriesToRemove.add(username);
                continue;
            }
        }
    }

    if (entriesToRemove.size > 0) {
        console.log(`Data Extract: Removing ${entriesToRemove.size} entries that did not match additional criteria.`);
        await redis.hDel(getExtractTempStoreKey(extractId), Array.from(entriesToRemove));
    }

    const actualEntriesToRewrite = Array.from(entriesToRewrite).filter(username => !entriesToRemove.has(username));
    if (actualEntriesToRewrite.length > 0) {
        const rewrittenData = fromPairs(actualEntriesToRewrite.map(username => [username, JSON.stringify(data[username])]));
        await redis.hSet(getExtractTempStoreKey(extractId), rewrittenData);
    }

    await redis.zRem(getExtractTempQueueKey(extractId), processingQueue);

    await scheduler.runJob<DataExtractJobData>({
        name: ControlSubredditJob.ContinueDataExtract,
        runAt: addSeconds(new Date(), 2),
        data: {
            extractId,
            conversationId,
            request: JSON.stringify(request),
            jobGuid: crypto.randomUUID(),
        },
    });
}

async function createDataExtract (
    extractId: string,
    request: ModmailDataExtract,
    conversationId: string,
) {
    const keys = await redis.hKeys(getExtractTempStoreKey(extractId));
    if (keys.length > 5000) {
        await reddit.modMail.reply({
            conversationId,
            body: `The data to export includes ${keys.length} records which exceeds the maximum of 5000. Detailed data cannot be shown.`,
            isInternal: true,
        });

        await redis.del(getExtractTempStoreKey(extractId), getExtractTempQueueKey(extractId));
        return;
    }

    const rawData = await redis.hGetAll(getExtractTempStoreKey(extractId));
    const data = Object.entries(rawData)
        .map(([username, data]) => ({ username, data: JSON.parse(data) as UserDetailsWithBioAndSocialLinks }));

    await redis.del(getExtractTempStoreKey(extractId), getExtractTempQueueKey(extractId));

    if (data.length === 0) {
        await reddit.modMail.reply({
            conversationId,
            body: "No records found with the provided criteria.",
            isInternal: true,
        });
        return;
    }

    const wikiPageName = "data-extract";

    let wikiPage: WikiPage | undefined;
    try {
        wikiPage = await reddit.getWikiPage(context.subredditName, "data-extract", {});
    } catch {
        //
    }

    const includeFlags = data.some(entry => entry.data.flags && entry.data.flags.length > 0);

    const markdown: json2md.DataObject[] = [
        { p: `Data export for ${data.length} ${pluralize("user", data.length)}.` },
    ];

    const criteriaBullets: string[] = [];
    if (request.status) {
        criteriaBullets.push(`Status: ${request.status.join(", ")}`);
    }
    if (request.submitter) {
        criteriaBullets.push(`Submitter: ${request.submitter}`);
    }
    if (request.operator) {
        criteriaBullets.push(`Operator: ${request.operator}`);
    }
    if (request.usernameRegex) {
        criteriaBullets.push(`Username Regex: \`${request.usernameRegex}\``);
    }
    if (request.flags) {
        criteriaBullets.push(`Includes Flags: ${request.flags.join(", ")}`);
    }
    if (request["~flags"]) {
        criteriaBullets.push(`Excludes Flags: ${request["~flags"].join(", ")}`);
    }
    if (request.since) {
        criteriaBullets.push(`Reported Since: ${request.since}`);
    }
    if (request.bioRegex) {
        criteriaBullets.push(`Bio Regex: \`${request.bioRegex}\``);
    }
    if (request.displayNameRegex) {
        criteriaBullets.push(`Display Name Regex: \`${request.displayNameRegex}\``);
    }
    if (request.socialLinkStartsWith) {
        criteriaBullets.push(`Social Link Starts With: ${request.socialLinkStartsWith}`);
    }
    if (request.evaluator) {
        criteriaBullets.push(`Evaluator: ${request.evaluator}`);
    }
    if (request.hitReason) {
        criteriaBullets.push(`Hit Reason: ${request.hitReason}`);
    }

    if (criteriaBullets.length > 0) {
        markdown.push({ p: "Criteria for this extract:" });
        markdown.push({ ul: criteriaBullets });
    }

    markdown.push({ p: "Extract command:" });
    markdown.push({ code: { content: `!extract ${JSON.stringify(request)}` } });

    if (data.length > 0 && request.status?.includes(UserStatus.Banned) && request.since && new Date(request.since) > subDays(new Date(), 14)) {
        // Generate a random four-character string for reversing classifications
        const randomString = Math.random().toString(36).substring(2, 6);

        markdown.push({ p: `To reverse the classifications of all users included in this extract, issue the following command in the next two hours:` });
        markdown.push({ code: { content: `!reverse-classification ${randomString}` } });

        await redis.set(`reversibleExtract:${randomString}`, JSON.stringify(data.map(entry => entry.username)), { expiration: addHours(new Date(), 2) });
    }

    const headers = ["User", "Tracking Post", "Status", "Reported At", "Last Update"];
    if (!request.omitUserDetails) {
        headers.push("Submitter");
        headers.push("Operator");
    }

    if (includeFlags && !request.omitUserDetails) {
        headers.push("Flags");
    }
    if (request.bioRegex) {
        headers.push("Bio Text");
    }
    if (request.socialLinkStartsWith) {
        headers.push("Social Link");
    }

    const rows: string[][] = [];

    for (const entry of data) {
        const row: string[] = [
            `[${entry.username}](https://www.reddit.com/user/${entry.username})`,
            `https://redd.it/${entry.data.trackingPostId.substring(3)}`,
            entry.data.userStatus,
            entry.data.reportedAt ? format(new Date(entry.data.reportedAt), "yyyy-MM-dd HH:mm") : "",
            entry.data.lastUpdate ? format(new Date(entry.data.lastUpdate), "yyyy-MM-dd HH:mm") : "",
        ];

        if (!request.omitUserDetails) {
            row.push(entry.data.submitter ?? "");
            row.push(entry.data.operator ?? "unknown");
        }

        if (includeFlags && !request.omitUserDetails) {
            row.push(entry.data.flags?.join(", ") ?? "");
        }

        if (request.bioRegex) {
            row.push(entry.data.bioText ?? "");
        }

        if (request.socialLinkStartsWith) {
            row.push(entry.data.socialLinks ?? "");
        }

        rows.push(row);
    }

    markdown.push({ table: { headers, rows } });
    const content = json2md(markdown);

    if (request.recheck) {
        if (data.length < 5000) {
            await Promise.all(data.map(entry => setCleanupForUser(entry.username, addSeconds(new Date(), 1))));
        } else {
            await reddit.modMail.reply({
                conversationId,
                body: `The data to export includes ${data.length} records, which exceeds the maximum of 5000 for rechecks. Users have not been queued for recheck.`,
                isInternal: true,
            });
        }
    }

    if (content.length > 512 * 1024) {
        await reddit.modMail.reply({
            conversationId,
            body: `The data to export includes ${data.length} records and exceeds the maximum size of 512KB. Please refine your request.`,
            isInternal: true,
        });
        return;
    }

    const result = await reddit.updateWikiPage({
        subredditName: context.subredditName,
        page: wikiPageName,
        content,
    });

    if (!wikiPage) {
        await reddit.updateWikiPageSettings({
            subredditName: context.subredditName,
            page: wikiPageName,
            // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
            permLevel: 2, // MODS_ONLY
            listed: true,
        });
    }

    const body: json2md.DataObject[] = [
        { p: `Data for ${data.length} ${pluralize("user", data.length)} exported to [wiki page](https://www.reddit.com/r/BotBouncer/wiki/${wikiPageName}?v=${result.revisionId}).` },
    ];

    if (request.recheck) {
        body.push({ p: "Users have been queued for recheck, please run the extract again in around 20-30 minutes." });
    }

    await reddit.modMail.reply({
        conversationId,
        body: json2md(body),
        isInternal: true,
    });
}

export async function resumeStuckExtracts () {
    const inProgressExtracts = await redis.zRange(IN_PROGRESS_EXTRACTS_KEY, 0, Date.now(), { by: "score" });

    if (inProgressExtracts.length > 0) {
        console.log(`Data Extracts: Found in-progress extracts: ${inProgressExtracts.map(entry => entry.member).join(", ")}`);
    }

    const firstInProgressExtract = inProgressExtracts.shift();
    if (!firstInProgressExtract) {
        return;
    }

    const extractJobData = await redis.get(getExtractDefinitionKey(firstInProgressExtract.member));
    if (!extractJobData) {
        await redis.zRem(IN_PROGRESS_EXTRACTS_KEY, [firstInProgressExtract.member]);
        console.log(`Data Extracts: Removed in-progress extract entry with missing job data: ${firstInProgressExtract.member}`);
        return;
    }

    const extractData = JSON.parse(extractJobData) as DataExtractJobData;
    extractData.jobGuid = crypto.randomUUID();

    console.log(`Data Extracts: Resuming stuck extract for extract ID: ${extractData.extractId}`);

    await scheduler.runJob<DataExtractJobData>({
        name: ControlSubredditJob.ContinueDataExtract,
        runAt: new Date(),
        data: extractData,
    });

    const remainingEntries = await redis.zCard(getExtractTempQueueKey(extractData.extractId));

    await reddit.modMail.reply({
        conversationId: extractData.conversationId,
        body: `Sorry - your data extract is taking longer than expected due to platform instability. It has been resumed and will continue processing. ${remainingEntries.toLocaleString()} users remain to process.`,
        isInternal: true,
    });
}
