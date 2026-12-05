import { reddit, TaskRequest, TaskResponse } from "@devvit/web/server";
import { hasEventBeenHandled } from "@fsvreddit/fsv-devvit-web-helpers";
import { addMinutes } from "date-fns";
import { Context } from "hono";
import { getSummaryForUser } from "../core/controlSubCore/userSummary";
import { markdownToText } from "../core";

export type AsyncSummaryJobData = {
    jobGuid: string;
    conversationId: string;
    username: string;
    archive?: boolean;
};

export const handleAsyncSummaryJob = async (c: Context) => {
    const request = await c.req.json<TaskRequest<AsyncSummaryJobData>>();

    if (await hasEventBeenHandled(`job:${request.data.jobGuid}`, { expiration: addMinutes(new Date(), 5) })) {
        console.warn(`Async Summary Job: Job with guid ${request.data.jobGuid} has already been handled, skipping.`);
        return c.json<TaskResponse>({
            success: false,
        }, 200);
    }

    const userSummary = await getSummaryForUser(request.data.username, "modmail");

    const messageChunks = markdownToText(userSummary);
    const firstMessage = messageChunks.shift();
    if (firstMessage) {
        await reddit.modMail.reply({
            conversationId: request.data.conversationId,
            body: firstMessage,
            isInternal: true,
        });
    }

    for (const chunk of messageChunks) {
        await reddit.modMail.reply({
            conversationId: request.data.conversationId,
            body: chunk,
            isInternal: true,
        });
    }

    if (request.data.archive) {
        await reddit.modMail.archiveConversation(request.data.conversationId);
    }

    return c.json<TaskResponse>({ success: true }, 200);
};
