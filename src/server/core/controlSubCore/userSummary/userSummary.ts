import { Comment, context, Post, reddit, settings, User, UserSocialLink } from "@devvit/web/server";
import { isT3, JsonValue, T3 } from "@devvit/web/shared";
import { EvaluationResult } from "@fsvreddit/bot-bouncer-types";
import { addMilliseconds, differenceInDays, differenceInHours, differenceInMilliseconds, differenceInMinutes, differenceInSeconds, Duration, format, formatDuration, getYear, intervalToDuration, startOfDecade } from "date-fns";
import json2md from "json2md";
import { ALL_RELEVANT_EVALUTORS, AppSetting, CONTROL_SUBREDDIT, getAccountInitialEvaluationResults, getInitialAccountProperties, getUserStatus, median, normaliseHitReason } from "../..";
import { getCommentsByUserWithRetry, getExtendedDevvit, getPostsByUserWithRetry, getUserOrUndefined, getUserSocialLinks } from "@fsvreddit/fsv-devvit-web-helpers";
import markdownEscape from "markdown-escape";
import { getEvaluatorVariables } from "../../userEvaluation";
import pluralize from "pluralize";
import { isUserPotentiallyBlockingBot } from "./blockChecker";
import { getSummaryExtras } from "./summaryExtras";
import { count } from "@wordpress/wordcount";
import { getAppealTextForUser } from "../modmail";
import { getSubmitterSuccessRate } from "../statistics";
import { compact, countBy, mean, uniq } from "lodash-es";

function formatDifferenceInDates (start: Date, end: Date) {
    const units: (keyof Duration)[] = ["years", "months", "days"];
    if (differenceInDays(end, start) < 2) {
        units.push("hours");
    }
    if (differenceInHours(end, start) < 6) {
        units.push("minutes");
    }
    if (differenceInMinutes(end, start) < 4) {
        units.push("seconds");
    }
    if (differenceInSeconds(end, start) < 1) {
        return "less than a second";
    }

    const duration = intervalToDuration({ start, end });
    return formatDuration(duration, { format: units });
}

function timeBetween (history: (Post | Comment)[], type: "min" | "max" | "10th") {
    if (history.length < 2) {
        return;
    }

    const diffs: number[] = [];

    for (let i = 0; i < history.length - 1; i++) {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const first = history[i]!;
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const second = history[i + 1]!;
        diffs.push(differenceInMilliseconds(first.createdAt, second.createdAt));
    }

    if (diffs.length === 0) {
        return undefined;
    }

    // Order diffs from smallest to largest
    diffs.sort((a, b) => a - b);
    let diff: number;

    if (type === "min") {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        diff = diffs[0]!;
    } else if (type === "max") {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        diff = diffs[diffs.length - 1]!;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    } else if (type === "10th") {
        const tenthIndex = Math.floor(diffs.length * 0.1);
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        diff = diffs[tenthIndex]!;
    } else {
        return;
    }

    const start = startOfDecade(new Date());
    const end = addMilliseconds(start, diff);

    return formatDifferenceInDates(start, end);
}

function averageInterval (history: (Post | Comment)[], mode: "mean" | "median") {
    if (history.length < 2) {
        return;
    }

    const differences: number[] = [];

    for (let i = 0; i < history.length - 1; i++) {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const first = history[i]!;
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const second = history[i + 1]!;
        differences.push(differenceInMilliseconds(first.createdAt, second.createdAt));
    }

    const start = startOfDecade(new Date());
    const end = addMilliseconds(start, Math.round(mode === "mean" ? mean(differences) : median(differences)));

    return formatDifferenceInDates(start, end);
}

function minMaxAvg (numbers: number[]) {
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    const avg = Math.round(mean(numbers));
    const mdn = Math.round(median(numbers));

    if (min === max) {
        return `All ${min.toLocaleString()}`;
    }

    return `Min: ${min.toLocaleString()}, `
        + `Max: ${max.toLocaleString()}, `
        + `Average: ${avg.toLocaleString()}, `
        + `Median: ${mdn.toLocaleString()}`;
}

function numberToBlock (input: number): string {
    switch (input) {
        case 0: return "";
        case 1: return "▁";
        case 2: return "▂";
        case 3: return "▃";
        case 4: return "▄";
        case 5: return "▅";
        case 6: return "▆";
        case 7: return "▇";
        case 8: return "█";
        default: throw new Error("Number out of range");
    }
}

function activityByTimeOfDay (history: (Post | Comment)[]): json2md.DataObject[] {
    const hours = countBy(history.map(item => item.createdAt.getHours()));
    const max = Math.max(...Object.values(hours));

    const headers: string[] = [];
    const values: string[] = [];

    for (let i = 0; i < 24; i++) {
        const value = hours[i] ?? 0;
        const blockHeight = Math.round(8 * value / max);
        headers.push(i.toString());
        values.push(numberToBlock(blockHeight));
    }

    const result: json2md.DataObject[] = [
        { h2: "Activity by time of day" },
        { table: { headers, rows: [values] } },
    ];

    return result;
}

function cleanedBio (bio: string, bannedDomains: string[]): string {
    let result = bio;
    for (const domain of bannedDomains) {
        result = result.replaceAll(domain, "[redacted]");
    }
    return result;
}

function getCommonEntriesForContent (items: Post[] | Comment[]): string[] {
    if (items.length === 0) {
        return [];
    }

    // Sort by date descending
    const sortedItems = items.slice().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const kind = isT3(sortedItems[0]!.id) ? "post" : "comment";

    const bullets: string[] = [];
    if (sortedItems.length > 2) {
        bullets.push(`Min time between ${kind}s: ${timeBetween(sortedItems, "min")}`);
        bullets.push(`10th percentile time between ${kind}s: ${timeBetween(sortedItems, "10th")}`);
        bullets.push(`Max time between ${kind}s: ${timeBetween(sortedItems, "max")}`);
        bullets.push(`Average time between ${kind}s: ${averageInterval(sortedItems, "mean")} (median: ${averageInterval(sortedItems, "median")})`);
    } else if (sortedItems.length === 2) {
        bullets.push(`Time between ${kind}s: ${timeBetween(sortedItems, "min")}`);
    }

    return bullets;
}

export function evaluationResultsToBullets (results: EvaluationResult[]) {
    const markdown: json2md.DataObject[] = [];

    for (const result of results) {
        let row = `**${result.botName}** matched`;
        if (result.hitReason) {
            const reasonToStore = normaliseHitReason(result.hitReason).reason;
            row += `: ${reasonToStore.length > 500 ? `${reasonToStore.substring(0, 500)}...` : reasonToStore}`;
        }
        markdown.push({ p: row });

        if (typeof result.hitReason === "object") {
            const detailRows: string[] = [];
            for (const detail of result.hitReason.details) {
                detailRows.push(`${detail.key}: ${detail.value.length > 500 ? `${detail.value.substring(0, 500)}...` : detail.value}`);
            }
            markdown.push({ ul: detailRows });
        }
    }
    return markdown;
}

function areSocialLinksDifferent (originalLinks: UserSocialLink[], currentLinks: UserSocialLink[]): boolean {
    const originalUrls = uniq(originalLinks.map(link => link.outboundUrl));
    const currentUrls = uniq(currentLinks.map(link => link.outboundUrl));

    if (originalUrls.length !== currentUrls.length) {
        return true;
    }

    for (const url of originalUrls) {
        if (!currentUrls.includes(url)) {
            return true;
        }
    }
    return false;
}

async function getPostDates (postIds: string[]): Promise<Record<T3, Date>> {
    try {
        const results = await getExtendedDevvit().redditAPIPlugins.Listings.ById({ postIds: postIds.join(",") }, context.metadata);
        if (!results.data) {
            return {};
        }

        const postDates: Record<T3, Date> = {};
        for (const post of results.data.children.map(entry => entry.data)) {
            if (!post?.id || !post.created) {
                continue;
            }
            postDates[`t3_${post.id}`] = new Date(post.created * 1000);
        }
        return postDates;
    } catch (error) {
        console.error("Error fetching post dates for post IDs", error);
        return {};
    }
}

async function getPostRecency (comments: Comment[]): Promise<string | undefined> {
    const postDates = await getPostDates(comments.map(comment => comment.postId));
    if (Object.keys(postDates).length === 0) {
        return;
    }

    const results = {
        withinADay: 0,
        withinAWeek: 0,
        older: 0,
    };

    for (const comment of comments) {
        const postDate = postDates[comment.postId];
        if (!postDate) {
            continue;
        }

        if (differenceInDays(comment.createdAt, postDate) <= 1) {
            results.withinADay++;
        } else if (differenceInDays(comment.createdAt, postDate) <= 7) {
            results.withinAWeek++;
        } else {
            results.older++;
        }
    }

    return `Comment Post Age: within 24h: ${results.withinADay}, within a week: ${results.withinAWeek}, older: ${results.older}`;
}

export async function getSummaryForUser (user: string, source: "modmail" | "submission", conversationId?: string): Promise<json2md.DataObject[]> {
    const userObj = await getUserOrUndefined(user);

    const username = userObj?.username ?? user;

    let userComments: Comment[] | undefined;
    let userPosts: Post[] | undefined;

    let pushshiftKind = "submission";
    let asKind = "posts";

    try {
        [userComments, userPosts] = await Promise.all([
            getCommentsByUserWithRetry({
                username,
                sort: "new",
                limit: 100,
            }),
            getPostsByUserWithRetry({
                username,
                sort: "new",
                limit: 100,
            }),
        ]);
    } catch (error) {
        console.error(`Error fetching user content for ${username}:`, error);
    }

    const userStatus = await getUserStatus(userObj?.username ?? username);
    const summary: json2md.DataObject[] = [];

    if (userPosts?.length === 0 && userComments && userComments.length > 0) {
        pushshiftKind = "comment";
        asKind = "comments";
    }

    const altSources = `Archive.org: [www](https://web.archive.org/web/${getYear(new Date())}0000000000*/https://www.reddit.com/user/${username}) | [old](https://web.archive.org/web/${getYear(new Date())}0000000000*/https://old.reddit.com/user/${username}) | [sh](https://web.archive.org/web/${getYear(new Date())}0000000000*/https://sh.reddit.com/user/${username}) | [Rechearch](https://rechear.ch/?kind=${pushshiftKind}&author=${username}&limit=100) | [Pushshift](https://shiruken.github.io/chearch/?kind=${pushshiftKind}&author=${username}&limit=100) | [Arctic Shift](https://fsvreddit.github.io/arcticredir/?author=${username}&type=${asKind})`;

    if (userStatus && source === "modmail") {
        const post = await reddit.getPostById(userStatus.trackingPostId as T3);

        let firstLine = `[${markdownEscape(username)}](https://www.reddit.com/user/${username}) is currently listed as ${userStatus.userStatus}, set by ${markdownEscape(userStatus.operator ?? "unknown")} at ${new Date(userStatus.lastUpdate).toUTCString()}`;
        if (userStatus.submitter) {
            firstLine += ` and reported by ${markdownEscape(userStatus.submitter)}`;
            const successRate = await getSubmitterSuccessRate(userStatus.submitter);
            if (successRate !== undefined) {
                firstLine += ` (${Math.round(successRate)}%)`;
            }
        }

        summary.push(
            { p: firstLine },
            { p: `[Link to submission](https://www.reddit.com${post.permalink}) | ${altSources}` },
        );
    } else if (source === "modmail") {
        summary.push({ p: `/u/${username} is not currently in r/BotBouncer's data store.` });
        summary.push({ p: altSources });
    } else /* source === "submission" */ {
        summary.push({ p: altSources });
    }

    if (!userObj) {
        summary.push({ p: `User Summary: User ${username} is already shadowbanned or suspended, so summary will not be created.` });
        return summary;
    }

    console.log(`User Summary: Creating summary for ${username}`);

    const evaluatorVariables = await getEvaluatorVariables();

    const accountAge = formatDifferenceInDates(userObj.createdAt, new Date());

    summary.push({ h2: `Account Properties` });

    const accountPropsBullets = [
        `Account age: ${accountAge}`,
        `Comment karma: ${userObj.commentKarma.toLocaleString()}`,
        `Post karma: ${userObj.linkKarma.toLocaleString()}`,
        `Verified Email: ${userObj.hasVerifiedEmail ? "Yes" : "No"}`,
        `Subreddit Moderator: ${userObj.isModerator ? "Yes" : "No"}`,
    ];

    if (userStatus?.flags && userStatus.flags.length > 0) {
        accountPropsBullets.push(`Account flags: ${userStatus.flags.join(", ")}`);
    }

    const socialLinks = await getUserSocialLinks(username);
    const uniqueSocialLinks = compact(uniq(socialLinks.map(link => link.outboundUrl)));
    if (uniqueSocialLinks.length > 0) {
        if (source === "modmail") {
            accountPropsBullets.push(`Social links: ${uniqueSocialLinks.join(", ")}`);
        } else {
            accountPropsBullets.push(`Social links: ${uniqueSocialLinks.length}`);
        }
    }

    const userHasGold = userObj.hasRedditPremium;
    if (userHasGold) {
        accountPropsBullets.push("User has Reddit Premium");
    }

    const userDisplayName = userObj.displayName;
    if (userDisplayName) {
        accountPropsBullets.push(`Display name: ${userDisplayName}`);
    }

    const userBio = userObj.about;
    const sitewideBannedDomains = evaluatorVariables["generic:sitewidebanneddomains"] as string[] | undefined ?? [];

    if (userBio.includes("\n")) {
        summary.push({ ul: accountPropsBullets });
        summary.push({ blockquote: cleanedBio(userBio, sitewideBannedDomains) });
    } else if (userBio.length > 0) {
        accountPropsBullets.push(`Bio: ${cleanedBio(userBio, sitewideBannedDomains)}`);
        summary.push({ ul: accountPropsBullets });
    } else {
        summary.push({ ul: accountPropsBullets });
    }

    if (source === "modmail") {
        const originalAccountProperties = await getInitialAccountProperties(username);
        if (originalAccountProperties.bioText && originalAccountProperties.bioText.trim() !== userBio.trim()) {
            if (userBio.includes("\n")) {
                summary.push({ p: "Original bio:" });
                summary.push({ blockquote: cleanedBio(originalAccountProperties.bioText, sitewideBannedDomains) });
            } else if (userBio.length > 0) {
                summary.push({ p: `Original bio: ${cleanedBio(originalAccountProperties.bioText, sitewideBannedDomains)}` });
            }
        }

        if (originalAccountProperties.displayName && originalAccountProperties.displayName.trim() !== userDisplayName.trim()) {
            summary.push({ p: `Original display name: ${originalAccountProperties.displayName}` });
        }

        if (originalAccountProperties.socialLinks.length > 0 && areSocialLinksDifferent(originalAccountProperties.socialLinks, socialLinks)) {
            summary.push({ p: `Original social links: ${uniq(originalAccountProperties.socialLinks.map(link => link.outboundUrl)).join(", ")}` });
        }
    }

    if (!userComments || !userPosts) {
        if (source === "modmail") {
            const initialEvaluatorsMatched = await getAccountInitialEvaluationResults(username);
            summary.push({ p: `At the point of initial evaluation, user matched ${initialEvaluatorsMatched.length} ${pluralize("evaluator", initialEvaluatorsMatched.length)}` });

            summary.push(...evaluationResultsToBullets(initialEvaluatorsMatched));
        }

        summary.push({ h2: "User Activity" });
        summary.push({ p: "An error occurred when fetching user activity. This may be due to the user being shadowbanned or suspended, or due to a Reddit bug that prevents some posts from being retrieved by the Dev Platform." });
        return summary;
    }

    const potentiallyBlocking = await isUserPotentiallyBlockingBot([...userComments, ...userPosts]);
    if (potentiallyBlocking) {
        accountPropsBullets.push("User is potentially blocking Bot Bouncer (their visible history only shows subs where app is installed)");
    } else if (potentiallyBlocking === undefined) {
        accountPropsBullets.push("Could not determine if user is blocking Bot Bouncer, as they have less than 5 distinct subreddits in their visible history");
    } else {
        accountPropsBullets.push("User is not blocking Bot Bouncer");
    }

    if (source === "modmail") {
        const initialEvaluatorsMatched = await getAccountInitialEvaluationResults(username);
        const matchedEvaluators = await evaluatorsMatched(userObj, [...userComments, ...userPosts], evaluatorVariables);
        if (matchedEvaluators.length > 0 || initialEvaluatorsMatched.length > 0) {
            summary.push({ h2: "Evaluation results" });
        }

        if (initialEvaluatorsMatched.length > 0) {
            summary.push({ p: `At the point of initial evaluation, user matched ${initialEvaluatorsMatched.length} ${pluralize("evaluator", initialEvaluatorsMatched.length)}` });

            summary.push(...evaluationResultsToBullets(initialEvaluatorsMatched));
        }

        if (matchedEvaluators.length > 0) {
            summary.push({ p: `User currently matches ${matchedEvaluators.length} ${pluralize("evaluator", matchedEvaluators.length)}` });

            const evaluationResults: EvaluationResult[] = [];

            for (const evaluator of matchedEvaluators) {
                if (!evaluator.hitReasons || evaluator.hitReasons.length === 0) {
                    evaluationResults.push({
                        botName: evaluator.name,
                        canAutoBan: evaluator.canAutoBan,
                        metThreshold: true,
                    });
                } else {
                    for (const hitReason of evaluator.hitReasons) {
                        evaluationResults.push({
                            botName: evaluator.name,
                            hitReason,
                            canAutoBan: evaluator.canAutoBan,
                            metThreshold: true,
                        });
                    }
                }
            }

            summary.push(...evaluationResultsToBullets(evaluationResults));
        }

        if (matchedEvaluators.length > 0 || initialEvaluatorsMatched.length > 0) {
            summary.push({ p: `[Evaluator Accuracy Stats](https://www.reddit.com/r/${CONTROL_SUBREDDIT}/wiki/statistics/evaluator-accuracy)` });
        }
    }

    try {
        const allModNotes = await reddit.getModNotes({
            user: username,
            limit: 100,
            subreddit: context.subredditName,
            filter: "NOTE",
        }).all();

        const relevantModNotes = allModNotes.filter(note => note.userNote?.note && note.operator.name && (note.operator.name !== context.appSlug || note.userNote.note.startsWith("u/")));

        if (relevantModNotes.length > 0) {
            summary.push({ h2: "Mod Notes" });
            for (const note of relevantModNotes) {
                summary.push({ p: `**${markdownEscape(note.operator.name ?? "unknown")}** on ${format(note.createdAt, "yyyy-MM-dd")}` });

                const usernameRegex = /^u\/([A-Za-z0-9_-]+)/;
                const match = usernameRegex.exec(note.userNote?.note ?? "");
                if (match) {
                    const noteUsername = match[1] ?? "unknown";
                    const usernote = (note.userNote?.note ?? "").replace(usernameRegex, `[${markdownEscape(noteUsername)}](https://www.reddit.com/user/${noteUsername})`);
                    summary.push({ blockquote: usernote });
                } else {
                    summary.push({ blockquote: note.userNote?.note ?? "" });
                }
            }
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`User Summary: Error fetching mod notes for ${username}: ${message}`);
        summary.push({ p: "An error occurred when fetching mod notes. This may be due to a Reddit bug that prevents some mod notes from being retrieved by the Dev Platform." });
    }

    const extras = getSummaryExtras(evaluatorVariables);

    if (userComments.length > 0) {
        summary.push({ h2: "Comments" });
        summary.push({ p: `User has ${userComments.length} ${pluralize("comment", userComments.length)}` });

        const bullets = getCommonEntriesForContent(userComments);

        bullets.push(`Length: ${minMaxAvg(userComments.map(comment => comment.body.length))}`);
        bullets.push(`Word count: ${minMaxAvg(userComments.map(comment => count(comment.body, "words", {})))}`);
        bullets.push(`Paragraphs: ${minMaxAvg(userComments.map(comment => comment.body.split("\n\n").length))}`);

        const commentsExtras = extras.filter(extra => extra.type === "comment");
        for (const extra of commentsExtras) {
            const regex = new RegExp(extra.regex, "u");
            const matchCount = userComments.filter(comment => regex.test(comment.body)).length;
            if (matchCount > 0) {
                bullets.push(`${extra.title}: ${matchCount} (${Math.round(100 * matchCount / userComments.length)}%)`);
            }
        }

        const topLevelPercentage = Math.floor(100 * userComments.filter(comment => isT3(comment.parentId)).length / userComments.length);
        bullets.push(`Top level comments: ${topLevelPercentage}% of total`);

        const editedCommentPercentage = Math.round(100 * userComments.filter(comment => comment.edited).length / userComments.length);
        if (editedCommentPercentage > 0) {
            bullets.push(`Edited comments: ${editedCommentPercentage}% of total`);
        }

        const subreddits = countBy(compact(userComments.map(comment => comment.subredditName)));
        bullets.push(`Comment subreddits: ${Object.entries(subreddits).map(([subreddit, count]) => `${markdownEscape(subreddit)}: ${count}`).join(", ")}`);

        const commentsPerPost = countBy(Object.values(countBy(userComments.map(comment => comment.postId))));
        bullets.push(`Comments per post: ${Object.entries(commentsPerPost).map(([count, posts]) => `${count} comments: ${posts}`).join(", ")}`);

        if (userComments.length < 90) {
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            bullets.push(`First comment was ${formatDifferenceInDates(userObj.createdAt, userComments[userComments.length - 1]!.createdAt)} after account creation`);
        }

        const commentPostAge = await getPostRecency(userComments);
        if (commentPostAge) {
            bullets.push(commentPostAge);
        }

        summary.push({ ul: bullets });
    }

    if (userPosts.length > 0) {
        summary.push({ h2: "Posts" });
        summary.push({ p: `User has ${userPosts.length} ${pluralize("post", userPosts.length)}` });

        const bullets = getCommonEntriesForContent(userPosts);

        const editedPostPercentage = Math.round(100 * userPosts.filter(post => post.edited).length / userPosts.length);
        if (editedPostPercentage > 0) {
            bullets.push(`Edited posts: ${editedPostPercentage}% of total`);
        }

        const postsExtras = extras.filter(extra => extra.type === "post");
        for (const extra of postsExtras) {
            const regex = new RegExp(extra.regex, "u");
            const matchCount = userPosts.filter(post => post.body && regex.test(post.body)).length;
            if (matchCount > 0) {
                bullets.push(`${extra.title}: ${matchCount} (${Math.round(100 * matchCount / userPosts.length)}%)`);
            }
        }

        const subreddits = countBy(compact(userPosts.map(post => post.subredditName)));
        bullets.push(`Post subreddits: ${Object.entries(subreddits).map(([subreddit, count]) => `${markdownEscape(subreddit)}: ${count}`).join(", ")}`);
        if (userPosts.length < 90) {
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            bullets.push(`First post was ${formatDifferenceInDates(userObj.createdAt, userPosts[userPosts.length - 1]!.createdAt)} after account creation`);
        }

        summary.push({ ul: bullets });
    }

    if (userComments.length > 0 || userPosts.length > 0) {
        summary.push(activityByTimeOfDay([...userComments, ...userPosts]));
    } else {
        summary.push({ h2: "Activity" });
        summary.push({ p: "User has no comments or posts visible on their profile" });
    }

    if (conversationId) {
        const appealRecords = await getAppealTextForUser(username, conversationId);
        if (appealRecords) {
            summary.push(...appealRecords);
        }
    }

    return summary;
}

export async function createUserSummary (username: string, postId: string) {
    const summary = await getSummaryForUser(username, "submission");

    const newComment = await reddit.submitComment({
        id: postId as T3,
        text: json2md(summary),
    });
    await newComment.remove();

    console.log(`User Summary: Summary created for ${username}`);
}

async function evaluatorsMatched (user: User, userHistory: (Post | Comment)[], evaluatorVariables: Record<string, JsonValue>): Promise<InstanceType<typeof ALL_RELEVANT_EVALUTORS[number]>[]> {
    const evaluatorsMatched: InstanceType<typeof ALL_RELEVANT_EVALUTORS[number]>[] = [];
    const openAIEvaluationKey = await settings.get<string>(AppSetting.OpenAIEvaluationKey);

    for (const Evaluator of ALL_RELEVANT_EVALUTORS) {
        const evaluator = new Evaluator(userHistory, undefined, evaluatorVariables);
        if (evaluator.evaluatorDisabled()) {
            continue;
        }

        if (evaluator.needsOpenAiKey && openAIEvaluationKey) {
            evaluator.setOpenAiKey(openAIEvaluationKey);
        }

        const userEvaluate = await Promise.resolve(evaluator.preEvaluateUser(user));
        if (!userEvaluate) {
            continue;
        }

        const fullEvaluate = await Promise.resolve(evaluator.evaluate(user));
        if (fullEvaluate) {
            evaluatorsMatched.push(evaluator);
        }
    }

    return evaluatorsMatched;
}

export async function regenerateSummary (username: string, post: Post) {
    const comment = await post.comments.all();
    const commentToDelete = comment.find(c => c.authorName === context.appSlug && c.body.includes("## Account Properties"));

    if (commentToDelete) {
        await commentToDelete.delete();
    }

    await createUserSummary(username, post.id);
}
