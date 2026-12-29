import { Comment, context, ModNote, Post, reddit, redis, settings, UserSocialLink } from "@devvit/web/server";
import Ajv from "ajv";
import { AppSetting, BIO_TEXT_STORE, CONTROL_SUBREDDIT, evaluateUserAccount, EvaluationResult, getAccountInitialEvaluationResults, getControlSubSettings, ModmailMessage, normaliseHitReason, sendMessageToWebhook, setUserStatusAndFlair, SOCIAL_LINKS_STORE, UserDetails } from "../../..";
import { AppealConfigWithCompiledRegexes, compileAppealConfigs, CompiledAppealRegexes, getAppealConfigRegexIssues } from "./appealConfigRegex";
import { parseAllDocuments } from "yaml";
import json2md from "json2md";
import { addMinutes, addSeconds, addWeeks, differenceInMonths, format, getYear, subDays, subMinutes } from "date-fns";
import { AppealConfig, appealConfigSchema, UserFlag, UserStatus } from "@fsvreddit/bot-bouncer-types";
import { getEvaluatorVariables } from "../../../userEvaluation";
import { sendMessageOnDelay } from "../delayedSend";
import { recordAppealHandled } from "../../statistics";
import { compact, countBy } from "lodash-es";
import { getSubstitutionsDocument } from "@fsvreddit/bot-bouncer-evaluation";
import { Octokit } from "octokit";
import { getCommentsAndPostsByUserWithRetry } from "@fsvreddit/fsv-devvit-web-helpers";

const APPEAL_CONFIG_REDIS_KEY = "AppealConfig";

export type CompiledAppealConfig = AppealConfigWithCompiledRegexes<AppealConfig>;

interface AppealOutcome {
    name: string;
    newStatus?: UserStatus | UserFlag;
    privateReply?: string;
    reply?: string;
    replyDelay?: {
        minMinutes: number;
        maxMinutes: number;
    };
    archive?: boolean;
    mute?: number;
    highlight?: boolean;
    respondToFurtherMessages?: boolean;
}

const defaultAppealOutcome: AppealOutcome = {
    name: "Default Appeal Reply",
    reply: `Your classification appeal has been received and will be reviewed by a moderator. If accepted, the result of your appeal will apply to any subreddit using /r/${CONTROL_SUBREDDIT}.

If Bot Bouncer has banned you from more than one subreddit, you don't need to appeal separately.`,
};

function regexesMatchText (regexes: RegExp[] | undefined, text: string | undefined): boolean {
    if (!regexes?.length || text === undefined) {
        return false;
    }

    return regexes.some(regex => regex.test(text));
}

function evaluationHitReasonMatches (evaluationResult: EvaluationResult, regexes: RegExp[] | undefined): boolean {
    if (!regexes?.length || !evaluationResult.hitReason) {
        return false;
    }

    return regexesMatchText(regexes, normaliseHitReason(evaluationResult.hitReason).reason);
}

function evaluationDetailMatches (evaluationResult: EvaluationResult, regexes: RegExp[] | undefined): boolean {
    if (!regexes?.length || !evaluationResult.hitReason || typeof evaluationResult.hitReason === "string") {
        return false;
    }

    return evaluationResult.hitReason.details.some(detail => regexesMatchText(regexes, detail.value));
}

export function evaluationResultMatchesRegexes (
    evaluationResult: EvaluationResult,
    evaluatorNameRegex?: RegExp[],
    evaluatorHitReasonRegex?: RegExp[],
    evaluatorDetailRegex?: RegExp[],
): boolean {
    if (evaluatorNameRegex !== undefined && !regexesMatchText(evaluatorNameRegex, evaluationResult.botName)) {
        return false;
    }

    if (evaluatorHitReasonRegex !== undefined && !evaluationHitReasonMatches(evaluationResult, evaluatorHitReasonRegex)) {
        return false;
    }

    if (evaluatorDetailRegex !== undefined && !evaluationDetailMatches(evaluationResult, evaluatorDetailRegex)) {
        return false;
    }

    return true;
}

function evaluationResultsContainMatch (
    evaluationResults: EvaluationResult[],
    evaluatorNameRegex?: RegExp[],
    evaluatorHitReasonRegex?: RegExp[],
    evaluatorDetailRegex?: RegExp[],
): boolean {
    return evaluationResults.some(evaluationResult => evaluationResultMatchesRegexes(
        evaluationResult,
        evaluatorNameRegex,
        evaluatorHitReasonRegex,
        evaluatorDetailRegex,
    ));
}

export interface NegatedAppealRegexContext {
    messageBody: string;
    initialEvaluationResults: EvaluationResult[];
    originalBio: string | undefined;
    originalSocialLinks: { outboundUrl: string }[];
}

export function negatedAppealRegexesExcludeConfig (
    regexes: CompiledAppealRegexes,
    context: NegatedAppealRegexContext,
): boolean {
    if (regexes["~messageBodyRegex"]?.some(regex => regex.test(context.messageBody))) {
        return true;
    }

    const hasInitialEvaluatorNegation =
        regexes["~evaluatorNameRegex"] !== undefined ||
        regexes["~evaluatorHitReasonRegex"] !== undefined ||
        regexes["~evaluatorDetailRegex"] !== undefined;

    if (
        hasInitialEvaluatorNegation &&
        evaluationResultsContainMatch(
            context.initialEvaluationResults,
            regexes["~evaluatorNameRegex"],
            regexes["~evaluatorHitReasonRegex"],
            regexes["~evaluatorDetailRegex"],
        )
    ) {
        return true;
    }

    if (
        context.originalBio &&
        regexes["~originalBioRegex"]?.some(regex => regex.test(context.originalBio ?? ""))
    ) {
        return true;
    }

    if (
        regexes["~originalSocialLinkRegex"]?.some(regex => context.originalSocialLinks.some(link => regex.test(link.outboundUrl)))
    ) {
        return true;
    }

    return false;
}

export function negatedCurrentEvaluationRegexesExcludeConfig (
    regexes: CompiledAppealRegexes,
    currentEvaluationResults: EvaluationResult[],
): boolean {
    if (evaluationResultsContainMatch(
        currentEvaluationResults,
        regexes["~currentEvaluatorNameRegex"],
        regexes["~currentEvaluatorHitReasonRegex"],
        regexes["~currentEvaluatorDetailRegex"],
    )) {
        return true;
    }

    return false;
}

function getSubstitutions (wikiPage: string): Record<string, string | string[]> {
    const substitutionsYaml = getSubstitutionsDocument(wikiPage);
    const documents = parseAllDocuments(substitutionsYaml);

    const results: Record<string, string | string[]> = {};

    const substitutionDocument = documents
        .map(doc => doc.toJSON() as Record<string, unknown>)
        .find(doc => doc.name === "substitutions");

    if (!substitutionDocument) {
        return {};
    }

    for (const [key, value] of Object.entries(substitutionDocument)) {
        if (key === "name") {
            continue;
        }

        if (typeof value === "string" || Array.isArray(value)) {
            results[key] = value;
        }
    }

    return results;
}

export async function validateAndSaveAppealConfig (): Promise<void> {
    const lastCommitHashKey = "LastAppealConfigCommitHash";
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
        path: "config/appeal-config.yaml",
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
        path: "config/appeal-config.yaml",
        mediaType: {
            format: "raw",
        },
    });

    // eslint-disable-next-line @typescript-eslint/no-unsafe-never
    const appealData = typeof fetchResult.data === "string" ? fetchResult.data as string : undefined;
    if (!appealData) {
        console.error("Failed to fetch appeal configuration data.");
        return;
    }

    let substitutions: Record<string, string | string[]>;
    try {
        substitutions = getSubstitutions(appealData);
    } catch {
        console.error("Failed to parse substitutions from the appeal config wiki page.");

        const webhookUrl = await getControlSubSettings().then(s => s.monitoringWebhook);
        if (webhookUrl) {
            await sendMessageToWebhook(webhookUrl, json2md([
                { p: `There was an error in the appeal configuration, last updated by ${commitDetails.author ?? "unknown"}` },
                { p: "Last known good values will be used until this is corrected." },
                { p: "The YAML on the appeal configuration page could not be parsed." },
            ]));
        }

        return;
    }

    let dataToParse = appealData;
    for (const [key, value] of Object.entries(substitutions)) {
        const valueToSubstitute = JSON.stringify(value);
        dataToParse = dataToParse.replaceAll(`{{${key}}}`, valueToSubstitute);
    }

    const documents = parseAllDocuments(dataToParse);

    const parsedConfigs = compact(documents.map(doc => doc.toJSON() as AppealConfig)).filter(item => item.name !== "substitutions");

    const ajv = new Ajv({
        coerceTypes: "array",
    });

    const validate = ajv.compile(appealConfigSchema);

    const issues: string[] = [];

    if (!validate(parsedConfigs)) {
        issues.push(ajv.errorsText(validate.errors));
    }

    issues.push(...getAppealConfigRegexIssues(parsedConfigs));

    let compiledConfigs: CompiledAppealConfig[] | undefined;
    if (issues.length === 0) {
        try {
            compiledConfigs = compileAppealConfigs(parsedConfigs);
        } catch (error) {
            issues.push(`Unable to compile appeal config: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    if (issues.length === 0 && compiledConfigs) {
        // Save the valid config to Redis and update the in-memory compiled cache.
        const configData = JSON.stringify(parsedConfigs);
        await redis.set(APPEAL_CONFIG_REDIS_KEY, configData);
        await redis.set(lastCommitHashKey, commitDetails.sha);
        console.log(`✨ Appeal config updated to commit ${commitDetails.sha}`);
        return;
    }

    console.error("Invalid appeal config:", issues);

    const webhookUrl = await getControlSubSettings().then(s => s.monitoringWebhook);
    if (webhookUrl) {
        await sendMessageToWebhook(webhookUrl, json2md([
            { p: `There was an error in the appeal configuration, last updated by ${commitDetails.author ?? "unknown"}:` },
            { p: "Last known good values will be used until this is corrected." },
            { ul: issues },
        ]));
    }
}

export function sortedAppealConfigs (configs: CompiledAppealConfig[]): CompiledAppealConfig[] {
    // Sort configs by priority (higher priority first), and then preserve the original order for configs with the same priority.
    return [...configs].sort((a, b) => {
        const priorityA = a.priority ?? 0;
        const priorityB = b.priority ?? 0;

        if (priorityA !== priorityB) {
            return priorityB - priorityA; // Higher priority first
        }

        return 0; // Preserve original order for same priority
    });
}

export async function getAppealConfig (): Promise<CompiledAppealConfig[]> {
    const configData = await redis.get(APPEAL_CONFIG_REDIS_KEY);
    if (!configData) {
        console.warn("No appeal config found in Redis. Returning empty config.");
        return [];
    }

    try {
        const configs = JSON.parse(configData) as AppealConfig[];
        return sortedAppealConfigs(compileAppealConfigs(configs));
    } catch (error) {
        console.error("Unable to compile stored appeal config; continuing with the last known good in-memory config:", error instanceof Error ? error.message : String(error));
        return [];
    }
}

function formatPlaceholders (input: string, userDetails: UserDetails): string {
    let output = input;
    let dateFormat: string;
    const date = new Date(userDetails.reportedAt ?? userDetails.lastUpdate);
    if (getYear(new Date()) !== getYear(date) && differenceInMonths(new Date(), date) > 6) {
        dateFormat = "MMMM do, yyyy";
    } else {
        dateFormat = "MMMM do";
    }

    output = output.replaceAll("{{classificationdate}}", format(new Date(userDetails.reportedAt ?? userDetails.lastUpdate), dateFormat));
    return output;
}

export enum AppealOutcomeType {
    Skipped = "skipped",
    Neutral = "neutral",
    StatusChanged = "statusChanged",
    AppealGranted = "appealGranted",
}

function isAppealGrantStatus (status: string | undefined): boolean {
    return status === UserStatus.Organic
        || status === UserFlag.HackedAndRecovered
        || status === UserFlag.Scammed
        || status === UserFlag.FutureNSFW;
}

export function shouldFetchModNotes (appealConfig: CompiledAppealConfig[]): boolean {
    return appealConfig.some(config => (config.modNoteTextRegex?.length ?? 0) > 0
        || (config["~modNoteTextRegex"]?.length ?? 0) > 0);
}

function hasEvaluatorRegexes (appealConfig: CompiledAppealConfig[]): boolean {
    return appealConfig.some(config => [
        config.compiledRegexes.currentEvaluatorHitReasonRegex,
        config.compiledRegexes.currentEvaluatorNameRegex,
        config.compiledRegexes.currentEvaluatorDetailRegex,
        config.compiledRegexes["~currentEvaluatorHitReasonRegex"],
        config.compiledRegexes["~currentEvaluatorNameRegex"],
        config.compiledRegexes["~currentEvaluatorDetailRegex"],
    ].some(regexes => (regexes?.length ?? 0) > 0));
}

function shouldFetchHistory (appealConfig: CompiledAppealConfig[]): boolean {
    if (appealConfig.some(config => config.hasMoreThanOneCommentOnPost !== undefined || config.hasNSFWPosts !== undefined)) {
        return true;
    }

    return hasEvaluatorRegexes(appealConfig);
}

export async function getMatchedAppealConfig (username: string, userDetails: UserDetails, appealConfig: CompiledAppealConfig[], modmailMessage: string | undefined, debug = false) {
    const initialAccountEvaluationResults = await getAccountInitialEvaluationResults(username);

    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    if (initialAccountEvaluationResults.length === 0 && appealConfig.every(config => config.evaluatorDetailRegex || config.evaluatorHitReasonRegex || config.evaluatorNameRegex)) {
        return;
    }

    const user = appealConfig.some(config => config.bioRegex !== undefined || config["~bioRegex"] !== undefined || config.socialLinkRegex !== undefined || config["~socialLinkRegex"] !== undefined) ? await reddit.getUserByUsername(username) : undefined;
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    const socialLinks = appealConfig.some(config => config.socialLinkRegex || config["~socialLinkRegex"]) ? await user?.getSocialLinks() ?? [] : [];

    const originalBio = await redis.hGet(BIO_TEXT_STORE, username);
    const originalSocialLinks = await redis.hGet(SOCIAL_LINKS_STORE, username)
        .then(data => data ? JSON.parse(data) as UserSocialLink[] : []);

    let modNotes: ModNote[] = [];

    if (shouldFetchModNotes(appealConfig)) {
        const exclusionRegex = /^u\/[a-zA-Z0-9_-]{3,16} reported:$/;
        modNotes = await reddit.getModNotes({
            subreddit: context.subredditName,
            user: username,
            filter: "NOTE",
        }).all().then(items => items.filter(item => item.userNote?.note && item.operator.name !== username && !exclusionRegex.test(item.userNote.note)));
    }

    let currentEvaluationResults: EvaluationResult[] | undefined;

    let history: (Post | Comment)[] = [];

    if (shouldFetchHistory(appealConfig)) {
        history = await getCommentsAndPostsByUserWithRetry({
            username,
            limit: 100,
            sort: "new",
        });
    }

    let matchedAppealConfig: CompiledAppealConfig | undefined;

    for (const config of appealConfig) {
        if (config.draft && !debug) {
            continue;
        }

        if (config.isHackedAppealConfig && userDetails.flags?.includes(UserFlag.NoGrant)) {
            if (debug) {
                console.log(`Appeals: isHackedAppealConfig skipped for ${config.name} due to NoGrant flag`);
            }
            continue;
        }

        try {
            const regexes = config.compiledRegexes;

            if (regexes.usernameRegex && !regexes.usernameRegex.some(regex => regex.test(username))) {
                if (debug) {
                    console.log(`Appeals: usernameRegex did not match for ${config.name}`);
                }
                continue;
            }

            if (regexes["~usernameRegex"]?.some(regex => regex.test(username))) {
                if (debug) {
                    console.log(`Appeals: ~usernameRegex matched username on ${config.name}`);
                }
                continue;
            }

            if (regexes.messageBodyRegex && !regexes.messageBodyRegex.some(regex => regex.test(modmailMessage ?? ""))) {
                if (debug) {
                    console.log(`Appeals: messageBodyRegex did not match for ${config.name}`);
                }
                continue;
            }

            const banDate = new Date(userDetails.reportedAt ?? userDetails.lastUpdate);

            if (config.banDateFrom && banDate < new Date(config.banDateFrom)) {
                if (debug) {
                    console.log(`Appeals: banDateFrom did not match for ${config.name}`);
                }
                continue;
            }

            if (config.banDateTo && banDate > new Date(config.banDateTo)) {
                if (debug) {
                    console.log(`Appeals: banDateTo did not match for ${config.name}`);
                }
                continue;
            }

            if (config.banDateBeforeDays !== undefined) {
                if (banDate > subDays(new Date(), config.banDateBeforeDays)) {
                    if (debug) {
                        console.log(`Appeals: banDateBeforeDays did not match for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.banDateAfterDays !== undefined) {
                if (banDate < subDays(new Date(), config.banDateAfterDays)) {
                    if (debug) {
                        console.log(`Appeals: banDateAfterDays did not match for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.submitter && config.submitter !== userDetails.submitter) {
                if (debug) {
                    console.log(`Appeals: submitter did not match for ${config.name}`);
                }
                continue;
            }

            if (config.operator && config.operator !== userDetails.operator) {
                if (debug) {
                    console.log(`Appeals: operator did not match for ${config.name}`);
                }
                continue;
            }

            if (
                regexes.evaluatorNameRegex !== undefined ||
                regexes.evaluatorHitReasonRegex !== undefined ||
                regexes.evaluatorDetailRegex !== undefined
            ) {
                if (!evaluationResultsContainMatch(
                    initialAccountEvaluationResults,
                    regexes.evaluatorNameRegex,
                    regexes.evaluatorHitReasonRegex,
                    regexes.evaluatorDetailRegex,
                )) {
                    continue;
                }
            }

            if (config.bioRegex) {
                if (!user?.about) {
                    if (debug) {
                        console.log(`Appeals: bioRegex cannot match due to lack of current bio for ${config.name}`);
                    }
                    continue;
                }

                if (!regexes.bioRegex?.some(regex => regex.test(user.about))) {
                    if (debug) {
                        console.log(`Appeals: bioRegex did not match for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config["~bioRegex"] && user?.about) {
                if (regexes["~bioRegex"]?.some(regex => regex.test(user.about))) {
                    if (debug) {
                        console.log(`Appeals: ~bioRegex matched current bio for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.originalBioRegex) {
                if (!originalBio) {
                    if (debug) {
                        console.log(`Appeals: originalBioRegex cannot match, user has no original bio stored for ${config.name}`);
                    }
                    continue;
                }

                if (!regexes.originalBioRegex?.some(regex => regex.test(originalBio))) {
                    if (debug) {
                        console.log(`Appeals: originalBioRegex did not match the user's original bio for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.socialLinkRegex) {
                if (!socialLinks.length) {
                    if (debug) {
                        console.log(`Appeals: socialLinkRegex cannot match as user has no current links for ${config.name}`);
                    }
                    continue;
                }

                if (!regexes.socialLinkRegex?.some(regex => socialLinks.some(link => regex.test(link.outboundUrl)))) {
                    if (debug) {
                        console.log(`Appeals: socialLinkRegex did not match for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config["~socialLinkRegex"] && socialLinks.length > 0) {
                if (regexes["~socialLinkRegex"]?.some(regex => socialLinks.some(link => regex.test(link.outboundUrl)))) {
                    if (debug) {
                        console.log(`Appeals: ~socialLinkRegex matched a current link for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.originalSocialLinkRegex) {
                if (originalSocialLinks.length === 0) {
                    if (debug) {
                        console.log(`Appeals: originalSocialLinkRegex cannot match due to no original links for ${config.name}`);
                    }
                    continue;
                }

                if (!regexes.originalSocialLinkRegex?.some(regex => originalSocialLinks.some(link => regex.test(link.outboundUrl)))) {
                    if (debug) {
                        console.log(`Appeals: originalSocialLinkRegex did not match an original link for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.flags) {
                if (!userDetails.flags || !config.flags.every(flag => userDetails.flags?.includes(flag))) {
                    if (debug) {
                        console.log(`Appeals: flags did not match for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config["~flags"]) {
                if (userDetails.flags && config["~flags"].some(flag => userDetails.flags?.includes(flag))) {
                    if (debug) {
                        console.log(`Appeals: ~flags matched a current flag for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.hasMoreThanOneCommentOnPost !== undefined) {
                const commentsPerPost = countBy(history.filter(item => "postId" in item).map(comment => comment.postId));
                const hasMoreThanOneCommentOnPost = Object.values(commentsPerPost).some(count => count > 1);

                if (config.hasMoreThanOneCommentOnPost !== hasMoreThanOneCommentOnPost) {
                    if (debug) {
                        console.log(`Appeals: user has more than one comment on post ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.hasNSFWPosts !== undefined) {
                const hasNSFWPosts = history.some(item => "nsfw" in item && item.nsfw);

                if (config.hasNSFWPosts !== hasNSFWPosts) {
                    if (debug) {
                        console.log(`Appeals: hasNSFWPosts failed as user has NSFW posts for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config.modNoteTextRegex) {
                if (!modNotes.some(modNote => regexes.modNoteTextRegex?.some(regex => regex.test(modNote.userNote?.note ?? "")))) {
                    if (debug) {
                        console.log(`Appeals: modNoteTextRegex did not match for ${config.name}`);
                    }
                    continue;
                }
            }

            if (config["~modNoteTextRegex"]) {
                if (modNotes.some(modNote => regexes["~modNoteTextRegex"]?.some(regex => regex.test(modNote.userNote?.note ?? "")))) {
                    if (debug) {
                        console.log(`Appeals: ~modNoteTextRegex matched a mod note for ${config.name}`);
                    }
                    continue;
                }
            }

            if (negatedAppealRegexesExcludeConfig(regexes, {
                messageBody: modmailMessage ?? "",
                initialEvaluationResults: initialAccountEvaluationResults,
                originalBio,
                originalSocialLinks,
            })) {
                continue;
            }

            if (
                regexes.currentEvaluatorNameRegex !== undefined ||
                regexes.currentEvaluatorHitReasonRegex !== undefined ||
                regexes.currentEvaluatorDetailRegex !== undefined
            ) {
                currentEvaluationResults ??= await evaluateUserAccount({
                    username,
                    variables: await getEvaluatorVariables(),
                    history,
                }, true);

                if (!evaluationResultsContainMatch(
                    currentEvaluationResults,
                    regexes.currentEvaluatorNameRegex,
                    regexes.currentEvaluatorHitReasonRegex,
                    regexes.currentEvaluatorDetailRegex,
                )) {
                    continue;
                }
            }

            const hasCurrentEvaluatorNegation =
                regexes["~currentEvaluatorNameRegex"] !== undefined ||
                regexes["~currentEvaluatorHitReasonRegex"] !== undefined ||
                regexes["~currentEvaluatorDetailRegex"] !== undefined;

            if (hasCurrentEvaluatorNegation) {
                currentEvaluationResults ??= await evaluateUserAccount({
                    username,
                    variables: await getEvaluatorVariables(),
                    history,
                }, true);

                if (negatedCurrentEvaluationRegexesExcludeConfig(regexes, currentEvaluationResults)) {
                    continue;
                }
            }

            matchedAppealConfig = config;
            break;
        } catch (error) {
            console.error(`Error processing appeal config ${config.name}:`, error instanceof Error ? error.message : String(error));
            continue;
        }
    }

    return matchedAppealConfig;
}

export async function handleAppeal (modmail: ModmailMessage, userDetails: UserDetails, recoveredOnly = false): Promise<AppealOutcomeType> {
    const username = modmail.participant;
    if (!username) {
        return AppealOutcomeType.Skipped;
    }

    let appealConfig = await getAppealConfig();
    if (recoveredOnly) {
        appealConfig = appealConfig.filter(config => config.isHackedAppealConfig && config.setStatus === UserFlag.HackedAndRecovered);
    }

    const matchedAppealConfig = await getMatchedAppealConfig(username, userDetails, appealConfig, modmail.bodyMarkdown);

    let appealOutcome: AppealOutcome;
    let appealOutcomeType: AppealOutcomeType = AppealOutcomeType.Neutral;

    if (matchedAppealConfig) {
        console.log(`Appeals: Found an appeal for user ${username}: ${matchedAppealConfig.name}`);
        await reddit.modMail.reply({
            conversationId: modmail.conversationId,
            body: `Appeal matched config: ${matchedAppealConfig.name}`,
            isInternal: true,
        });

        appealOutcome = {
            name: matchedAppealConfig.name,
            newStatus: matchedAppealConfig.setStatus,
            privateReply: matchedAppealConfig.privateReply,
            reply: matchedAppealConfig.reply,
            replyDelay: matchedAppealConfig.replyDelay,
            archive: matchedAppealConfig.archive,
            mute: matchedAppealConfig.mute,
            highlight: matchedAppealConfig.highlight,
            respondToFurtherMessages: matchedAppealConfig.respondToFurtherMessages,
        };
    } else if (recoveredOnly) {
        return AppealOutcomeType.Skipped;
    } else {
        console.log(`Appeals: No specific appeal config matched for user ${username}, using default reply.`);
        appealOutcome = defaultAppealOutcome;
    }

    if (appealOutcome.newStatus && userDetails.trackingPostId) {
        await setUserStatusAndFlair({
            username,
            newStatusOrFlag: appealOutcome.newStatus,
            operator: context.appSlug,
            currentDetails: userDetails,
        });

        appealOutcomeType = isAppealGrantStatus(appealOutcome.newStatus) ? AppealOutcomeType.AppealGranted : AppealOutcomeType.StatusChanged;
        if (appealOutcomeType === AppealOutcomeType.AppealGranted && !recoveredOnly) {
            await recordAppealHandled(context.appSlug);
        }
    }

    if (appealOutcome.privateReply) {
        await reddit.modMail.reply({
            conversationId: modmail.conversationId,
            body: formatPlaceholders(appealOutcome.privateReply, userDetails),
            isInternal: true,
        });
    }

    if (appealOutcome.reply) {
        let replyMessage = `${formatPlaceholders(appealOutcome.reply, userDetails)}\n\n`;

        if (appealOutcome.replyDelay) {
            let sendAt: Date;
            if (appealOutcome.replyDelay.minMinutes >= appealOutcome.replyDelay.maxMinutes) {
                sendAt = addMinutes(new Date(), appealOutcome.replyDelay.minMinutes);
            } else {
                const delayMinutes = Math.floor(Math.random() * (appealOutcome.replyDelay.maxMinutes - appealOutcome.replyDelay.minMinutes + 1)) + appealOutcome.replyDelay.minMinutes;
                sendAt = addMinutes(new Date(), delayMinutes);
            }

            await sendMessageOnDelay({
                conversationId: modmail.conversationId,
                message: replyMessage,
                archive: appealOutcome.archive,
                sendAt,
            });
        } else {
            if (appealOutcome.mute) {
                replyMessage += "*This is an automated response.*";
            } else if (matchedAppealConfig) {
                replyMessage += "*This is an automated response, but replies will be read. Please allow 24 hours for a response.*";
            } else {
                replyMessage += "*This is an automated response. Please allow 24 hours for a response but we will aim to respond sooner.*";
            }

            await sendMessageOnDelay({
                conversationId: modmail.conversationId,
                message: replyMessage,
                archive: appealOutcome.archive,
                sendAt: addSeconds(new Date(), 20),
            });
        }
    }

    if (appealOutcome.mute === 3 || appealOutcome.mute === 7 || appealOutcome.mute === 28) {
        let muteDuration: 72 | 168 | 672 | undefined;
        switch (appealOutcome.mute) {
            case 3:
                muteDuration = 72;
                break;
            case 7:
                muteDuration = 168;
                break;
            case 28:
                muteDuration = 672;
                break;
        }

        await reddit.modMail.muteConversation({
            conversationId: modmail.conversationId,
            numHours: muteDuration,
        });
    }

    if (appealOutcome.highlight) {
        await reddit.modMail.highlightConversation(modmail.conversationId);
    }

    if (appealOutcome.respondToFurtherMessages === true) {
        await setRespondToFurtherMessagesFlag(modmail.conversationId);
    }

    return appealOutcomeType;
}

function getRespondToFurtherMessagesKey (conversationId: string): string {
    return `RespondToFurtherMessages:${conversationId}`;
}

async function setRespondToFurtherMessagesFlag (conversationId: string): Promise<void> {
    await redis.set(getRespondToFurtherMessagesKey(conversationId), "true", { expiration: addWeeks(new Date(), 4) });
}

export async function getRespondToFurtherMessagesFlag (conversationId: string): Promise<boolean> {
    const value = await redis.get(getRespondToFurtherMessagesKey(conversationId));
    return value === "true";
}

export async function clearRespondToFurtherMessagesFlag (conversationId: string): Promise<void> {
    await redis.del(getRespondToFurtherMessagesKey(conversationId));
}
