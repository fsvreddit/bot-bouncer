import type { Context } from "hono";
import { context, reddit, TaskRequest, TaskResponse } from "@devvit/web/server";
import { CONTROL_SUBREDDIT, getUsernameFromUrl, handleControlSubSubmission } from "../core";
import { hasEventBeenHandled } from "@fsvreddit/fsv-devvit-web-helpers";
import { subMinutes } from "date-fns";

export type UnprocessedSubmissionsJobData = {
    jobGuid: string;
};

export const handleUnprocessedSubmissionsJobJob = async (c: Context) => {
    const jobRequest = await c.req.json<TaskRequest<UnprocessedSubmissionsJobData>>();

    if (await hasEventBeenHandled(`job:${jobRequest.data.jobGuid}`)) {
        return c.json<TaskResponse>({ message: "Event has already been handled" }, 200);
    }

    if (context.subredditName !== CONTROL_SUBREDDIT) {
        throw new Error("Job should only run on the control subreddit");
    }

    const modQueue = await reddit.getModQueue({
        subreddit: CONTROL_SUBREDDIT,
        type: "post",
        limit: 1000,
    }).all().then(posts => posts.filter(post => post.authorName !== context.appSlug && post.createdAt < subMinutes(new Date(), 10) && getUsernameFromUrl(post.url)));

    const firstUnprocessedSubmission = modQueue.shift();
    if (!firstUnprocessedSubmission) {
        return c.json<TaskResponse>({ message: "No unprocessed submissions found" }, 200);
    }

    await handleControlSubSubmission({
        postId: firstUnprocessedSubmission.id,
        authorName: firstUnprocessedSubmission.authorName,
        url: firstUnprocessedSubmission.url,
    });

    return c.json<TaskResponse>({ success: true }, 200);
};
