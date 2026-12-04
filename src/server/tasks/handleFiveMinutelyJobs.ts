import { context, scheduler, TaskRequest, TaskResponse } from "@devvit/web/server";
import type { Context } from "hono";
import { CONTROL_SUBREDDIT, ControlSubredditJob, queueRenameUserJob } from "../core";
import { AccountReviewJobData, CheckPermissionQueueItemJobData, FlaggedRechecksQueueJobData, ModmailArchiverJobData, PendingUserReevaluationJobData, RecoveredAccountsData, UnprocessedSubmissionsJobData } from ".";
import { addSeconds } from "date-fns";
import { processHighlightedModmailQueue } from "../core/controlSubCore/modmail";
import { gatherTokenStatistics } from "../core/controlSubCore/aiAnalysis";
import { updateAppealStatistics, updateClassificationStatistics } from "../core/controlSubCore/statistics";
import { hasEventBeenHandled } from "@fsvreddit/fsv-devvit-web-helpers";

export const handleFiveMinutelyJob = async (c: Context) => {
    if (context.subredditName !== CONTROL_SUBREDDIT) {
        throw new Error("Five minutely jobs are only run in the control subreddit.");
    }

    const request = await c.req.json<TaskRequest>();
    if (await hasEventBeenHandled(`job:${request.name}`, { expiration: addSeconds(new Date(), 10) })) {
        console.warn(`Event ${request.name} has already been handled.`);
        return c.json<TaskResponse>({ message: "Event has already been handled." }, 200);
    }

    await scheduler.runJob<CheckPermissionQueueItemJobData>({
        name: ControlSubredditJob.CheckPermissionQueueItems,
        runAt: new Date(),
        data: { firstRun: true, jobGuid: crypto.randomUUID() },
    });

    await scheduler.runJob<AccountReviewJobData>({
        name: ControlSubredditJob.AccountReview,
        runAt: new Date(),
        data: { firstRun: true, jobGuid: crypto.randomUUID() },
    });

    await scheduler.runJob<FlaggedRechecksQueueJobData>({
        name: ControlSubredditJob.FlaggedUsersRechecks,
        data: { firstRun: true, jobGuid: crypto.randomUUID() },
        runAt: new Date(),
    });

    await scheduler.runJob<RecoveredAccountsData>({
        name: ControlSubredditJob.AutoAccountRecovery,
        runAt: addSeconds(new Date(), 5),
        data: {
            firstRun: true,
            jobGuid: crypto.randomUUID(),
        },
    });

    await scheduler.runJob<ModmailArchiverJobData>({
        name: ControlSubredditJob.ModmailArchiver,
        data: {
            jobGuid: crypto.randomUUID(),
            firstRun: true,
        },
        runAt: addSeconds(new Date(), 10),
    });

    await scheduler.runJob<PendingUserReevaluationJobData>({
        name: ControlSubredditJob.PendingUserReevaluation,
        data: {
            firstRun: true,
            jobGuid: crypto.randomUUID(),
        },
        runAt: addSeconds(new Date(), 30),
    });

    await scheduler.runJob<UnprocessedSubmissionsJobData>({
        name: ControlSubredditJob.UnprocessedSubmissionsHandler,
        data: {
            jobGuid: crypto.randomUUID(),
        },
        runAt: addSeconds(new Date(), 15),
    });

    await Promise.allSettled([
        processHighlightedModmailQueue(),
        gatherTokenStatistics(),
        updateClassificationStatistics(),
        updateAppealStatistics(),
        queueRenameUserJob(),
    ]);

    return c.json<TaskResponse>({ success: true }, 200);
};
