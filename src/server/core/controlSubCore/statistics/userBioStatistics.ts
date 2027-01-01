import { redis, scheduler, TaskRequest } from "@devvit/web/server";
import { addHours, addMinutes, addSeconds, differenceInMinutes, format, subWeeks } from "date-fns";
import json2md from "json2md";
import { StatsUserEntry, userIsBanned } from "./statsHelpers";
import { BIO_TEXT_STORE, ControlSubredditJob, decodedText, encodedText, expireKeyAt, hMGetAsRecord, hSetChunked, sha256hash, zRangeAsRecord } from "../..";
import { hasEventBeenHandled } from "@fsvreddit/fsv-devvit-web-helpers";
import { getEvaluatorVariable, getEvaluatorVariables, getRedisSubstitionValue, setRedisSubstititionValue } from "../../userEvaluation";
import escapeStringRegexp from "escape-string-regexp";
import { AsyncWikiUpdateJobData, BioStatsJobData } from "../../../tasks";
import { chunk } from "lodash-es";

const BIO_STATS_UPDATE_IN_PROGRESS = "BioTextStatsUpdateInProgressKey";
const STUCK_JOB_KEY = "BioTextStatsStuckJobKey";

function getBioQueueKey (statsId: string): string {
    return `bioTextQueue:${statsId}`;
}

function getBioStatsTempStoreKey (statsId: string): string {
    return `bioTextStatsTempStore:${statsId}`;
}

function getBioStatsCountsKey (statsId: string): string {
    return `bioTextStatsCounts:${statsId}`;
}

interface BioRecord {
    bioText: string;
    lastSeen: number;
    hits: number;
    users: string[];
    inEvaluators: ("auto" | "defined handles" | "manual")[];
}

function appendedArray (existing: string[], newItem: string, limit = 5): string[] {
    if (existing.includes(newItem)) {
        return existing;
    }
    return [...existing, newItem].slice(-limit);
}

async function clearDownTemporaryKeys (statsId: string) {
    await redis.del(getBioQueueKey(statsId), getBioStatsTempStoreKey(statsId), getBioStatsCountsKey(statsId));
}

export async function updateBioStatistics (allEntries: StatsUserEntry[]) {
    if (await redis.exists(BIO_STATS_UPDATE_IN_PROGRESS)) {
        console.log("Bio Stats: Update already in progress, skipping this run");
        return;
    }

    const statsId = Date.now().toString();

    const recentData = allEntries
        .filter(item => item.data.reportedAt && new Date(item.data.reportedAt) >= subWeeks(new Date(), 4))
        .filter(item => userIsBanned(item.data));

    await clearDownTemporaryKeys(statsId);

    const chunkedData = chunk(recentData, 20000);

    await Promise.all(chunkedData.map(entries => redis.zAdd(getBioQueueKey(statsId), ...entries.map(item => ({ member: item.username, score: item.data.reportedAt ?? 0 })))));
    await expireKeyAt(getBioQueueKey(statsId), addHours(new Date(), 2));

    console.log(`Bio Stats: queued ${recentData.length} users for bio stats processing`);

    console.log("Bio Stats: Queueing first bio stats update job");
    await scheduler.runJob<BioStatsJobData>({
        name: ControlSubredditJob.BioStatsUpdate,
        runAt: addSeconds(new Date(), 5),
        data: { statsId, jobGuid: crypto.randomUUID() },
    });
}

function anyRegexMatches (text: string, regexes: RegExp[]): boolean {
    for (const regex of regexes) {
        const start = Date.now();
        const matched = regex.test(text);
        if (Date.now() - start > 100) {
            console.warn(`Regex test took longer than 100ms for text: ${text}, regex: ${regex.source}`);
        }
        if (matched) {
            return true;
        }
    }
    return false;
}

type StuckBioJobData = BioStatsJobData & { stuckAt: number };

interface ConfiguredBioRegexes {
    entriesToAllowlist: RegExp[];
    automaticEntries: RegExp[];
    definedHandlesSubstitutionValue: RegExp | undefined;
    definedHandleEntries: RegExp[];
    configuredEntries: RegExp[];
    expireAt?: Date;
}

let cachedConfiguredBioRegexes: ConfiguredBioRegexes | undefined;

export function clearCachedConfiguredBioRegexes () {
    cachedConfiguredBioRegexes = undefined;
}

async function getConfiguredBioRegexes (): Promise<ConfiguredBioRegexes> {
    if (cachedConfiguredBioRegexes?.expireAt && cachedConfiguredBioRegexes.expireAt > new Date()) {
        return cachedConfiguredBioRegexes;
    }

    const evaluatorVariables = await getEvaluatorVariables();

    const entriesToAllowlist = (evaluatorVariables["biotext:entriesToAllowlist"] as string[] | undefined ?? []).map(entry => new RegExp(entry, "u"));

    const existingAutomaticEntries = new Set(await getRedisSubstitionValue<string[]>("biotext") ?? []);
    const existingSubstitionValue = Array.from(existingAutomaticEntries).map(entry => new RegExp(entry, "u"));
    const configuredBioRegexes = (evaluatorVariables["biotext:bantext"] as string[] | undefined ?? [])
        .filter(entry => !existingAutomaticEntries.has(entry))
        .map(entry => new RegExp(entry, "u"));

    const definedHandlesPrefix = evaluatorVariables["biotextdefinedhandles:newPrefix"] as string | undefined ?? "";
    const definedHandlesSuffix = evaluatorVariables["biotextdefinedhandles:newSuffix"] as string | undefined ?? "";
    const definedHandlesSubstitutionValue = evaluatorVariables["substitutions:definedhandles"] as string | undefined;

    const definedHandlesRegexes: RegExp[] = [];
    if (definedHandlesSubstitutionValue) {
        definedHandlesRegexes.push(new RegExp(`${definedHandlesPrefix}(?:${definedHandlesSubstitutionValue})${definedHandlesSuffix}`, "u"));
    }

    cachedConfiguredBioRegexes = {
        entriesToAllowlist,
        automaticEntries: existingSubstitionValue,
        definedHandlesSubstitutionValue: definedHandlesSubstitutionValue ? new RegExp(`${definedHandlesPrefix}(?:${definedHandlesSubstitutionValue})${definedHandlesSuffix}`, "u") : undefined,
        definedHandleEntries: definedHandlesRegexes,
        configuredEntries: configuredBioRegexes,
        expireAt: addMinutes(new Date(), 5),
    };

    return cachedConfiguredBioRegexes;
}

export async function updateBioStatisticsJob (event: TaskRequest<BioStatsJobData>) {
    const jobGuid = event.data.jobGuid as string | undefined;
    if (jobGuid && await hasEventBeenHandled(`job:${jobGuid}`, { expiration: addMinutes(new Date(), 5) })) {
        console.warn(`Update Bio Statistics Job: Job with guid ${jobGuid} has already been handled, skipping.`);
        return;
    }

    if (!event.data.batch && await redis.exists(STUCK_JOB_KEY)) {
        console.warn("Update Bio Statistics Job: A stuck job exists, skipping new batch.");
        return;
    }

    if (!event.data.batch) {
        clearCachedConfiguredBioRegexes();
    }

    const runLimit = addSeconds(new Date(), 15);

    await redis.set(BIO_STATS_UPDATE_IN_PROGRESS, "true", { expiration: addSeconds(new Date(), 30) });

    const stuckJobData: StuckBioJobData = { ...event.data, stuckAt: Date.now() };
    await redis.set(STUCK_JOB_KEY, JSON.stringify(stuckJobData), { expiration: addMinutes(new Date(), 5) });

    const batchSize = event.data.batchSize ?? 5000;

    const statsId = event.data.statsId;

    const queueItems = await redis.zRange(getBioQueueKey(statsId), 0, batchSize - 1);
    if (Object.keys(queueItems).length === 0) {
        console.log("Bio Stats: No users in queue, generating report");
        await redis.del(STUCK_JOB_KEY);
        clearCachedConfiguredBioRegexes();
        await scheduler.runJob<BioStatsJobData>({
            name: ControlSubredditJob.BioStatsGenerateReport,
            runAt: addSeconds(new Date(), 2),
            data: {
                statsId,
                jobGuid: crypto.randomUUID(),
            },
        });
        return;
    }

    const batch = event.data.batch ?? 1;
    const remainingEntries = await redis.zCard(getBioQueueKey(statsId));
    console.log(`Bio Stats: Running bio statistics gather job (batch ${batch}, remaining: ${remainingEntries})`);

    const configuredBioRegexes = await getConfiguredBioRegexes();

    const userBios = await hMGetAsRecord(redis, BIO_TEXT_STORE, queueItems.map(item => item.member));
    const bioHashes = new Map<string, string>();

    const hashesToRetrieve = new Set<string>();

    for (const item of queueItems) {
        const userBio = userBios[item.member];
        if (userBio) {
            const hash = sha256hash(userBio);
            hashesToRetrieve.add(hash);
            bioHashes.set(item.member, hash);
        }
    }

    const existingRecords = await hMGetAsRecord(redis, getBioStatsTempStoreKey(statsId), Array.from(hashesToRetrieve));
    const newRecordsToStore = new Map<string, BioRecord>();

    console.log(`Bio Stats: Processing user bios (batch ${batch})`);

    const processed: string[] = [];
    let biosStored = 0;

    const bioTextCounts: Record<string, number> = {};

    while (queueItems.length > 0 && new Date() < runLimit && processed.length < batchSize) {
        const firstEntry = queueItems.shift();
        if (!firstEntry) {
            break;
        }

        const username = firstEntry.member;
        const bioText: string | undefined = userBios[username];

        if (!bioText || bioText.trim().length < 4) {
            processed.push(username);
            continue;
        }

        if (configuredBioRegexes.entriesToAllowlist.some(regex => regex.test(bioText))) {
            processed.push(username);
            continue;
        }

        const hashedText = bioHashes.get(username) ?? sha256hash(bioText);

        let recordForBio = newRecordsToStore.get(hashedText);

        if (!recordForBio) {
            if (existingRecords[hashedText]) {
                recordForBio = JSON.parse(existingRecords[hashedText]) as BioRecord;
            } else {
                const inEvaluators: ("auto" | "defined handles" | "manual")[] = [];
                if (anyRegexMatches(bioText, configuredBioRegexes.automaticEntries)) {
                    inEvaluators.push("auto");
                }

                if (configuredBioRegexes.definedHandlesSubstitutionValue?.test(bioText)) {
                    if (anyRegexMatches(bioText, configuredBioRegexes.definedHandleEntries)) {
                        inEvaluators.push("defined handles");
                    }
                }

                if (anyRegexMatches(bioText, configuredBioRegexes.configuredEntries)) {
                    inEvaluators.push("manual");
                }

                recordForBio = {
                    bioText: encodedText(bioText),
                    hits: 0,
                    users: [],
                    lastSeen: 0,
                    inEvaluators,
                };
            }
        }

        recordForBio.hits += 1;
        recordForBio.users = appendedArray(recordForBio.users, username);
        recordForBio.lastSeen = Math.max(recordForBio.lastSeen, firstEntry.score);
        newRecordsToStore.set(hashedText, recordForBio);
        biosStored++;

        bioTextCounts[hashedText] = recordForBio.hits;

        processed.push(username);
    }

    if (processed.length > 0) {
        await redis.zRem(getBioQueueKey(statsId), processed);
    }

    const bioTextCountEntries = Object.entries(bioTextCounts).map(([encodedBioText, count]) => ({ member: encodedBioText, score: count }));
    if (bioTextCountEntries.length > 0) {
        console.log(`Bio Stats: Updating counts for ${bioTextCountEntries.length} bio texts with multiple hits`);
        await redis.zAdd(getBioStatsCountsKey(statsId), ...bioTextCountEntries);
        await expireKeyAt(getBioStatsCountsKey(statsId), addHours(new Date(), 1));
    }

    if (newRecordsToStore.size > 0) {
        const recordsToStoreObject: Record<string, string> = Object.fromEntries(Array.from(newRecordsToStore.entries()).map(([key, value]) => [key, JSON.stringify(value)]));
        await hSetChunked(redis, getBioStatsTempStoreKey(statsId), recordsToStoreObject);
        await expireKeyAt(getBioStatsTempStoreKey(statsId), addHours(new Date(), 1));
    }

    console.log(`Bio Stats: Processed ${processed.length} users, stored ${newRecordsToStore.size} bios for ${biosStored} users, batch ${batch} complete.`);

    await scheduler.runJob<BioStatsJobData>({
        name: ControlSubredditJob.BioStatsUpdate,
        runAt: addSeconds(new Date(), 1),
        data: {
            statsId,
            batch: batch + 1,
            jobGuid: crypto.randomUUID(),
            batchSize: processed.length + 1000,
        },
    });
}

export async function generateBioStatisticsReport (event: TaskRequest<BioStatsJobData>) {
    console.log("Bio Stats: Generating bio statistics report");

    const statsId = event.data.statsId;
    if (!statsId) {
        console.error("Bio Stats: No statsId provided in job data, cannot generate report");
        return;
    }

    const widelySeenItems = await zRangeAsRecord(redis, getBioStatsCountsKey(statsId), 10, "+inf", { by: "score" });

    for (let i = 9; i > 1; i--) {
        const additionalItems = await zRangeAsRecord(redis, getBioStatsCountsKey(statsId), i, i, { by: "score" });
        Object.assign(widelySeenItems, additionalItems);
    }

    const bioRecords = await hMGetAsRecord(redis, getBioStatsTempStoreKey(statsId), Object.keys(widelySeenItems));
    console.log(`Bio Stats: Retrieved ${Object.keys(bioRecords).length} bio records for report generation`);

    const configuredBioRegexes = await getEvaluatorVariable<string[]>("biotext:bantext") ?? [];

    const reusedRecords = Object.entries(bioRecords)
        .map(([bioText, record]) => ({ bioText: decodedText(bioText), record: JSON.parse(record) as BioRecord }));

    if (reusedRecords.length === 0) {
        console.log("Bio Stats: No reused bio texts found, skipping report generation");
        return;
    }

    console.log(`Bio Stats: Found ${reusedRecords.length} reused bio texts`);

    reusedRecords.sort((a, b) => b.record.hits - a.record.hits);

    console.log("Bio Stats: Sorted records. Generating report content");

    const content: json2md.DataObject[] = [];

    const notCoveredByEvaluatorData: json2md.DataObject[] = [];
    const coveredByEvaluatorData: json2md.DataObject[] = [];

    const distinctBiosSet = new Set<string>();

    content.push({ h1: "User Bio Text" });
    content.push({ p: "You generally don't need to action any of these directly. The exception is for short bios which are not added to the configuration automatically for safety reasons. " });
    for (const record of reusedRecords) {
        const currentContent: json2md.DataObject[] = [];
        const bioText = decodedText(record.record.bioText);
        currentContent.push({ blockquote: bioText });
        distinctBiosSet.add(bioText);
        const listRows: string[] = [];

        listRows.push(
            `Last seen: ${format(record.record.lastSeen, "MMM dd")}`,
            `Distinct users: ${record.record.hits}`,
        );
        if (record.record.inEvaluators.length > 0) {
            listRows.push(`In Evaluators: ${record.record.inEvaluators.join(", ")}`);
        }
        listRows.push(`Example users: ${record.record.users.slice(-5).map(user => `u/${user}`).join(", ")}`);

        currentContent.push({ ul: listRows });
        currentContent.push({ hr: {} });

        if (record.record.inEvaluators.length > 0) {
            if (record.record.hits > 3) {
                coveredByEvaluatorData.push(...currentContent);
            }
        } else {
            if (record.record.lastSeen > subWeeks(new Date(), 1).getTime()) {
                notCoveredByEvaluatorData.push(...currentContent);
            }
        }
    }

    content.push({ h2: "Bio text not covered by Evaluator configuration and seen in the last week" });
    if (notCoveredByEvaluatorData.length === 0) {
        content.push({ p: "None" });
    } else {
        content.push(...notCoveredByEvaluatorData);
    }

    content.push({ h2: "Bio text covered by Evaluator configuration and seen in the last four weeks" });
    content.push({ p: "Now only shows entries used more than three times." });
    if (coveredByEvaluatorData.length === 0) {
        content.push({ p: "None" });
    } else {
        content.push(...coveredByEvaluatorData);
    }

    if (configuredBioRegexes.length > 0) {
        const bullets: string[] = [];
        for (const regex of configuredBioRegexes) {
            if (!reusedRecords.some(record => new RegExp(regex, "u").exec(decodedText(record.record.bioText)))) {
                bullets.push(`\`${regex}\``);
            }
        }

        if (bullets.length > 0) {
            content.push({ h2: "Regexes not seen in the last two weeks" });
            content.push({ p: "The following bio regexes are in the Evaluator Configuration but have not been seen in the last two weeks:" });
            content.push({ ul: bullets });
        }
    }

    console.log("Bio Stats: Updating bio statistics wiki page");
    const wikiUpdateData: AsyncWikiUpdateJobData = {
        jobGuid: crypto.randomUUID(),
        subredditName: "botbouncer",
        page: "statistics/biotext",
        content: json2md(content),
    };

    console.log(`Bio Stats: Queueing wiki update job for biotext stats`);
    await scheduler.runJob<AsyncWikiUpdateJobData>({
        name: ControlSubredditJob.AsyncWikiUpdate,
        data: wikiUpdateData,
        runAt: new Date(),
    });

    await clearDownTemporaryKeys(statsId);
    await redis.del(BIO_STATS_UPDATE_IN_PROGRESS);
    console.log("Bio Stats: Completed bio statistics report generation and cleanup");

    const distinctBios = Array.from(distinctBiosSet)
        .filter(bio => bio.split(" ").length > 3 || bio.length > 15)
        .map(bio => `^${escapeStringRegexp(bio)}$`);

    const existingSubstitionValue = new Set(await getRedisSubstitionValue<string[]>("biotext") ?? []);

    if (distinctBios.length === existingSubstitionValue.size && distinctBios.every(value => existingSubstitionValue.has(value))) {
        return;
    }

    await setRedisSubstititionValue("biotext", distinctBios);
    console.log(`Bio Stats: Updated biotext substitution value with ${distinctBios.length} entries`);
}

export async function resumeStuckBioJob () {
    const stuckJobDataJson = await redis.get(STUCK_JOB_KEY);
    if (!stuckJobDataJson) {
        return;
    }

    const stuckJobData = JSON.parse(stuckJobDataJson) as StuckBioJobData;
    if (differenceInMinutes(new Date(), new Date(stuckJobData.stuckAt)) > 1) {
        console.log("Bio Stats: Resuming stuck bio job");
        const newJobData: BioStatsJobData = {
            statsId: stuckJobData.statsId,
            batch: stuckJobData.batch,
            jobGuid: crypto.randomUUID(),
        };

        await scheduler.runJob<BioStatsJobData>({
            name: ControlSubredditJob.BioStatsUpdate,
            data: newJobData,
            runAt: new Date(),
        });
    }
}
