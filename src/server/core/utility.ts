import { cache, context, redis } from "@devvit/web/server";
import { isBanned, isModerator } from "@fsvreddit/fsv-devvit-web-helpers";
import { HitReason, HitReasonDetailed, UserFlag, UserStatus } from "@fsvreddit/bot-bouncer-types";
import { addDays, addHours, formatDuration, intervalToDuration } from "date-fns";
import { deflate, inflate } from "pako";
import { getControlSubSettings } from "./controlSubSettings";
import { createHash } from "crypto";
import json2md from "json2md";

export function getUsernameFromUrl (url: string) {
    const urlRegex = /reddit\.com\/u(?:ser)?\/([\w_-]+)\/?(?:[?/].+)?$/i;
    const matches = urlRegex.exec(url);
    if (matches?.length !== 2) {
        return;
    }

    const [, username] = matches;
    return username;
}

export async function isModeratorWithCache (username: string, subreddit?: string): Promise<boolean> {
    if (username === "AutoModerator" || username === `${subreddit ?? context.subredditName}-ModTeam`) {
        return true;
    }

    const cacheKey = `modStatusValue:${subreddit ?? context.subredditName}:${username}`;
    const cachedValue = await redis.get(cacheKey);
    if (cachedValue !== undefined) {
        return JSON.parse(cachedValue) as boolean;
    }

    const isAMod = await isModerator(subreddit ?? context.subredditName, username);

    await redis.set(cacheKey, JSON.stringify(isAMod), { expiration: addHours(new Date(), 1) });
    return isAMod;
}

function getBanCacheKey (username: string, subredditName: string) {
    return `banStatusValue:${subredditName}:${username}`;
}

export async function removeCachedBanStatus (username: string) {
    const cacheKey = getBanCacheKey(username, context.subredditName);
    await redis.del(cacheKey);
}

export async function isBannedWithCache (username: string, subredditName?: string, cacheUntil?: Date): Promise<boolean> {
    const cacheKey = getBanCacheKey(username, subredditName ?? context.subredditName);
    const cachedValue = await redis.get(cacheKey);
    if (cachedValue !== undefined) {
        return JSON.parse(cachedValue) as boolean;
    }

    const isUserBanned = await isBanned(subredditName ?? context.subredditName, username);
    await redis.set(cacheKey, JSON.stringify(isUserBanned), { expiration: cacheUntil ?? addDays(new Date(), 1) });
    return isUserBanned;
}

export function domainFromUrl (url: string): string | undefined {
    if (!url || url.startsWith("/")) {
        // Reddit internal link or crosspost
        return;
    }

    const hostname = new URL(url).hostname;
    const trimmedHostname = hostname.startsWith("www.") ? hostname.substring(4) : hostname;

    return trimmedHostname;
}

export function median (numbers: number[]): number {
    if (numbers.length === 0) {
        throw new Error("Cannot calculate median of an empty array.");
    }

    const sorted = numbers.sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);

    if (sorted.length % 2 === 0) {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const left = sorted[middle - 1]!;
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const right = sorted[middle]!;
        return (left + right) / 2;
    }

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return sorted[middle]!;
}

export async function sendMessageToWebhook (webhookUrl: string, message: string): Promise<string | undefined> {
    const validWebhookRegex = /^https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
    if (!validWebhookRegex.test(webhookUrl)) {
        console.error("Invalid Discord webhook URL:", webhookUrl);
        return;
    }

    const params = {
        content: message.replaceAll("\n\n\n", "\n\n").replaceAll("\n\n", "\n"),
    };

    const pathParams = new URLSearchParams();
    pathParams.append("wait", "true");

    try {
        const result = await fetch(
            `${webhookUrl}?${pathParams}`,
            {
                method: "post",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(params),
            },
        );
        if (!result.ok) {
            const responseBody = await result.text();
            console.error(`Webhook send failed with status ${result.status}:`, responseBody);
            return;
        }

        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const json = await result.json();
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
        const messageId = json.id;
        if (typeof messageId !== "string" || messageId.length === 0) {
            console.error("Webhook send succeeded but response did not include a valid message id.");
            return;
        }

        console.log("Webhook message sent, status:", result.status);
        return messageId;
    } catch (error) {
        console.error("Error sending message to webhook:", error);
    }
}

export async function updateWebhookMessage (webhookUrl: string, messageId: string, newMessage: string): Promise<boolean> {
    const params = {
        content: newMessage.replaceAll("\n\n\n", "\n\n").replaceAll("\n\n", "\n"),
    };

    try {
        const result = await fetch(
            `${webhookUrl}/messages/${messageId}`,
            {
                method: "patch",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(params),
            },
        );
        if (!result.ok) {
            const responseBody = await result.text();
            console.error(`Webhook update failed with status ${result.status}:`, responseBody);
            return false;
        }

        console.log("Webhook message updated, status:", result.status);
        return true;
    } catch (error) {
        console.error("Error updating message to webhook:", error);
        return false;
    }
}

export function encodedText (input: string): string {
    return Buffer.from(input, "utf-8").toString("base64");
}

export function decodedText (input: string): string {
    return Buffer.from(input, "base64").toString("utf-8");
}

export function postIdToShortLink (postId: string): string {
    return `https://redd.it/${postId.replace("t3_", "")}`;
}

export function conditionallyCompressString (input: string): string {
    const compressed = `c:${Buffer.from(deflate(input, { level: 9 })).toString("base64")}`;

    // In the unlikely event that the input starts with c: (this is intended for JSON so not likely),
    // return the compressed value to avoid errors in decompression.
    if (input.startsWith("c:")) {
        return compressed;
    }

    return compressed.length < input.length ? compressed : input;
}

export function conditionallyDecompressString (input: string): string {
    if (input.startsWith("c:")) {
        return Buffer.from(inflate(Buffer.from(input.substring(2), "base64"))).toString();
    } else {
        return input;
    }
}

export function formatTimeSince (date: Date): string {
    const interval = intervalToDuration({ start: date, end: new Date() });
    return formatDuration(interval, { format: ["days", "hours", "minutes"] });
}

export function normaliseHitReason (hitReason: HitReason): HitReasonDetailed {
    if (typeof hitReason === "string") {
        return {
            reason: hitReason,
            details: [],
        };
    } else {
        return hitReason;
    }
}

export function normaliseHitReasons (hitReasons: HitReason[]): HitReasonDetailed[] {
    return hitReasons.map(normaliseHitReason);
}

export async function accountIsBotBouncerApp (username?: string) {
    if (!username) {
        return false;
    }

    if (username === context.appSlug) {
        return true;
    }

    return await cache(async () => {
        const controlSubSettings = await getControlSubSettings();
        const botBouncerBots = new Set(controlSubSettings.botBouncerBots.map(username => username.toLowerCase()));
        return botBouncerBots.has(username.toLowerCase());
    }, { key: `accountIsBotBouncerApp:${username}`, ttl: 20 });
}

export function getHitReasonText (hitReasonInput?: HitReason): string | undefined {
    const hitReason = hitReasonInput ? normaliseHitReason(hitReasonInput) : undefined;

    let hitReasonText: string | undefined;
    if (hitReason) {
        hitReasonText = hitReason.reason;
        if (hitReason.details.length > 0) {
            hitReasonText += `\n${hitReason.details.map(d => `- ${d.key} : ${d.value}`).join("\n")}`;
        }
    }

    return hitReasonText;
}

export function statusOrFlagToStatusAndFlags (statusOrFlag: UserStatus | UserFlag): { status: UserStatus; flags: UserFlag[] | undefined } {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
    if (Object.values(UserStatus).includes(statusOrFlag as UserStatus)) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
        return { status: statusOrFlag as UserStatus, flags: undefined };
    } else {
        return {
            status: statusOrFlag === UserFlag.Locked ? UserStatus.Banned : UserStatus.Organic,
            // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
            flags: [statusOrFlag as UserFlag],
        };
    }
}

export function sha256hash (input: string): string {
    return createHash("sha256").update(input).digest("hex");
}

export function markdownToText (markdown: json2md.DataObject[], limit = 8000): string[] {
    const text = json2md(markdown);
    if (text.length < limit) {
        return [text];
    }

    const chunks: string[] = [];

    let workingChunk = "";
    for (const line of text.split("\n")) {
        if (workingChunk.length + line.length + 1 > limit) {
            chunks.push(workingChunk);
            workingChunk = "";
        }
        workingChunk += line + "\n";
    }
    if (workingChunk.length > 0) {
        chunks.push(workingChunk);
    }

    return chunks;
}
