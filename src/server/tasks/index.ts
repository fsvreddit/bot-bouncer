import { DevvitRouteDefinition, DevvitRouteType } from "devvit-routes-helper";
import { ClientSubredditJob, ControlSubredditJob, UniversalJob } from "../core/schedulerJobNames.js";
import { handleAccountReviewJob } from "./handleAccountReview.js";
import { handleAutoAccountRecoveryJob } from "./handleAutoAccountRecovery.js";
import { handleClassificationChangesJob } from "./handleClassificationChanges.js";
import { handleClassificationReversalsJob, handleDeleteRecordsForRemovedUsersJob, handleReversePostCreationQueueJob } from "./handleEvaluatorReversals.js";
import { handleCleanupJob } from "./handleCleanupJob.js";
import { handleClientSubAnnouncementsJob } from "./handleClientSubAnnouncements.js";
import { handleConfigWikiChangeJob } from "./handleConfigWikiChange.js";
import { handleEvaluateKarmaFarmingSubsJob, handleQueueKarmaFarmingSubsJob } from "./handleEvaluateKarmaFarmingSubs.js";
import { handleRapidJob } from "./handleRapidJob.js";
import { handleModQueueRemovalJob } from "./handleModQueueRemoval.js";
import { handleUpgradeNotifier } from "@fsvreddit/fsv-devvit-web-helpers";
import { handleContinueDataExtract, handleStartDataExtract } from "./handleDataExtract.js";
import { handleEvaluateUserJob } from "./handleEvaluateUser.js";
import { handleFlaggedUserRechecksJob } from "./handleFlaggedUserRechecks.js";
import { handleModmailArchiverJob } from "./handleModmailArchiver.js";
import { handleNotifyModTeamOnDemodJob } from "./handleNotifyModTeamOnDemod.js";
import { handleOpenAILookupAndRespondJob, handleOpenAISummaryGatherJob, handleOpenAIUpdateTokenStatsJob } from "./handleOpenAI.js";
import { handlePendingUserReevaluationJob } from "./handlePendingUserReevaluation.js";
import { handleCheckPermissionQueueItemsJob, handlePermissionCheckEnqueueJob } from "./handlePermissionChecks.js";
import { handleQueueClassificationChangesJob } from "./handleQueueClassificationChanges.js";
import { handleDelayedMessageJob } from "./handleDelayedMessages.js";
import { handleDigestSummaryJob } from "./handleDigestSummary.js";
import { handleEvaluatorVariableUpdateJob } from "./handleEvaluatorVariableUpdate.js";
import { handleUptimeMonitorJob } from "./handleUptimeMonitor.js";
import { handleMinutelyJob } from "./handleMinutelyJob.js";
import { handleFiveMinutelyJob } from "./handleFiveMinutelyJobs.js";
import { handleSixHourlyJob, handleSixHourlyJobPart2 } from "./handleSixHourlyJobs.js";
import { handleAsyncWikiUpdateJob } from "./handleAsyncWikiUpdate.js";
import { handleConditionalStatsUpdateJob } from "./handleConditionalStatsUpdate.js";
import { handleDefinedHandlesStatsInitializerJob, handleGatherDefinedHandlesStatsJob, handleStoreDefinedHandlesDataJob } from "./handleDefinedHandlesStats.js";
import { handleBuildEvaluatorAccuracyStatisticsJob, handleEvaluatorAccuracyInitializerJob } from "./handleEvaluatorAccuracyStats.js";
import { handleMainStatisticsJob } from "./handleMainStatistics.js";
import { handleCreateSummariesForPendingUsersJob, handlePendingUserFinderJob } from "./handlePendingUserStats.js";
import { handleGenerateBioStatisticsReportJob, handleUpdateBioStatsJob } from "./handleBioTextStats.js";
import { handleRedosCheckerJob } from "./handleRedosChecker.js";
import { handleExternalSubmissionsQueueJob } from "./handleExternalSubmissionsQueue.js";
import { handleUnprocessedSubmissionsJobJob } from "./handleUnprocessedSubmissions.js";
import { handleSocialLinksStatisticsJob } from "./handleSocialLinksStatistics.js";
import { handleUpdateSubmitterSuccessRateJob } from "./handleUpdateSubmitterSuccessRate.js";
import { handleProcessRenameQueueJob } from "./handleProcessRenameQueue.js";
import { handleAsyncSummaryJob } from "./handleAsyncSummary.js";

// Universal job data
export { type CleanupJobData } from "./handleCleanupJob.js";

// Control subreddit job data
export { type AccountReviewJobData } from "./handleAccountReview.js";
export { type RecoveredAccountsData } from "./handleAutoAccountRecovery.js";
export { type ClassificationReversalsJobData, type DeleteRecordsForRemovedUsersData, type ReversePostCreationQueueData } from "./handleEvaluatorReversals.js";
export { type HandleConfigWikiChangeRequestData } from "./handleConfigWikiChange.js";
export { type EvaluateKarmaFarmingSubsEventData } from "./handleEvaluateKarmaFarmingSubs.js";
export { type DataExtractJobData } from "./handleDataExtract.js";
export { type EvaluateUserJobData } from "./handleEvaluateUser.js";
export { type FlaggedRechecksQueueJobData } from "./handleFlaggedUserRechecks.js";
export { type ModmailArchiverJobData } from "./handleModmailArchiver.js";
export { type OpenAISummaryGatherData, type OpenAISummaryLookupAndRespondData, type UpdateTokenStatsMessageData } from "./handleOpenAI.js";
export { type PendingUserReevaluationJobData } from "./handlePendingUserReevaluation.js";
export { type CheckPermissionQueueItemJobData } from "./handlePermissionChecks.js";
export { type DelayedMessageJobData } from "./handleDelayedMessages.js";
export { type UpdateEvaluatorVariablesEventData } from "./handleEvaluatorVariableUpdate.js";
export { type SixHourlyJobData, type SixHourlyJobPart2Data } from "./handleSixHourlyJobs.js";
export { type AsyncWikiUpdateJobData } from "./handleAsyncWikiUpdate.js";
export { type ConditionalStatsUpdateJobData } from "./handleConditionalStatsUpdate.js";
export { type DefinedHandlesStatsInitializerJobData, type DefinedHandlesStatsJobData, type StoreDefinedHandlesDataJobData } from "./handleDefinedHandlesStats.js";
export { type EvaluatorAccuracyInitialiserData, type BuildEvaluatorAccuracyStatisticsJobData } from "./handleEvaluatorAccuracyStats.js";
export { type UpdateMainStatisticsPageJobData } from "./handleMainStatistics.js";
export { type PendingUserFinderJobData, type CreateSummariesForPendingUsersJobData } from "./handlePendingUserStats.js";
export { type BioStatsJobData } from "./handleBioTextStats.js";
export { type RedosCheckerJobData } from "./handleRedosChecker.js";
export { type ExternalSubmissionQueueData } from "./handleExternalSubmissionsQueue.js";
export { type UnprocessedSubmissionsJobData } from "./handleUnprocessedSubmissions.js";
export { type SocialLinksStatisticsJobData } from "./handleSocialLinksStatistics.js";
export { type UpdateSubmitterSuccessRateJobData } from "./handleUpdateSubmitterSuccessRate.js";
export { type ProcessRenameQueueJobData } from "./handleProcessRenameQueue.js";
export { type AsyncSummaryJobData } from "./handleAsyncSummary.js";

// Client sub job data
export { type HandleClassificationChangesData } from "./handleClassificationChanges.js";
export { type NotifyModTeamOnDemodRequestData } from "./handleNotifyModTeamOnDemod.js";

const universalTaskRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.Task,
        jobName: UniversalJob.Cleanup,
        path: "/internal/tasks/cleanup-job",
        handler: handleCleanupJob,
    },
];

const controlSubredditTaskRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.AccountReview,
        path: "/internal/tasks/account-review",
        handler: handleAccountReviewJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.AutoAccountRecovery,
        path: "/internal/tasks/auto-account-recovery",
        handler: handleAutoAccountRecoveryJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ClassificationReversals,
        path: "/internal/tasks/classification-reversals",
        handler: handleClassificationReversalsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.DeleteRecordsForRemovedUsers,
        path: "/internal/tasks/delete-records-for-removed-users",
        handler: handleDeleteRecordsForRemovedUsersJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.PostCreationQueueReversals,
        path: "/internal/tasks/post-creation-queue-reversals",
        handler: handleReversePostCreationQueueJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.HandleConfigWikiChange,
        path: "/internal/tasks/handle-config-wiki-change",
        handler: handleConfigWikiChangeJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.QueueKarmaFarmingSubs,
        path: "/internal/tasks/queue-karma-farming-subs",
        handler: handleQueueKarmaFarmingSubsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.EvaluateKarmaFarmingSubs,
        path: "/internal/tasks/evaluate-karma-farming-subs",
        handler: handleEvaluateKarmaFarmingSubsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.RapidJob,
        path: "/internal/tasks/rapid-job",
        handler: handleRapidJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.PerformMinutelyJobs,
        path: "/internal/tasks/perform-minutely-jobs",
        handler: handleMinutelyJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.Perform5MinutelyJobs,
        path: "/internal/tasks/perform-5-minutely-jobs",
        handler: handleFiveMinutelyJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.Perform6HourlyJobs,
        path: "/internal/tasks/perform-6-hourly-jobs",
        handler: handleSixHourlyJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.Perform6HourlyJobsPart2,
        path: "/internal/tasks/perform-6-hourly-jobs-part2",
        handler: handleSixHourlyJobPart2,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.StartDataExtract,
        path: "/internal/tasks/start-data-extract",
        handler: handleStartDataExtract,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ContinueDataExtract,
        path: "/internal/tasks/continue-data-extract",
        handler: handleContinueDataExtract,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.EvaluateUser,
        path: "/internal/tasks/evaluate-user",
        handler: handleEvaluateUserJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.FlaggedUsersRechecks,
        path: "/internal/tasks/flagged-user-rechecks",
        handler: handleFlaggedUserRechecksJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ModmailArchiver,
        path: "/internal/tasks/modmail-archiver",
        handler: handleModmailArchiverJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.OpenAISummaryGather,
        path: "/internal/tasks/openai-summary-gather",
        handler: handleOpenAISummaryGatherJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.OpenAISummaryLookup,
        path: "/internal/tasks/openai-summary-lookup",
        handler: handleOpenAILookupAndRespondJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.OpenAIUpdateTokenStatsMessage,
        path: "/internal/tasks/openai-update-token-stats-message",
        handler: handleOpenAIUpdateTokenStatsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.PendingUserReevaluation,
        path: "/internal/tasks/pending-user-reevaluation",
        handler: handlePendingUserReevaluationJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.CheckPermissionQueueItems,
        path: "/internal/tasks/check-permission-queue-items",
        handler: handleCheckPermissionQueueItemsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ProcessDelayedMessages,
        path: "/internal/tasks/process-delayed-messages",
        handler: handleDelayedMessageJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.UpdateEvaluatorVariables,
        path: "/internal/tasks/update-evaluator-variables",
        handler: handleEvaluatorVariableUpdateJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.UptimeAndMessageCheck,
        path: "/internal/tasks/uptime-monitor",
        handler: handleUptimeMonitorJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.AsyncWikiUpdate,
        path: "/internal/tasks/async-wiki-update",
        handler: handleAsyncWikiUpdateJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ConditionalStatsUpdate,
        path: "/internal/tasks/conditional-stats-update",
        handler: handleConditionalStatsUpdateJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.DefinedHandlesStatisticsInitialiser,
        path: "/internal/tasks/defined-handles-statistics-initialiser",
        handler: handleDefinedHandlesStatsInitializerJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.DefinedHandlesStatistics,
        path: "/internal/tasks/defined-handles-statistics",
        handler: handleGatherDefinedHandlesStatsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.DefinedHandlesPostStore,
        path: "/internal/tasks/defined-handles-post-store",
        handler: handleStoreDefinedHandlesDataJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.EvaluatorAccuracyStatisticsInitialiser,
        path: "/internal/tasks/evaluator-accuracy-statistics-initialiser",
        handler: handleEvaluatorAccuracyInitializerJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.EvaluatorAccuracyStatistics,
        path: "/internal/tasks/evaluator-accuracy-statistics",
        handler: handleBuildEvaluatorAccuracyStatisticsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.MainStatisticsUpdate,
        path: "/internal/tasks/main-statistics-update",
        handler: handleMainStatisticsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.CreateSummaries,
        path: "/internal/tasks/create-summaries-for-pending-users",
        handler: handleCreateSummariesForPendingUsersJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.PendingUserFinder,
        path: "/internal/tasks/pending-user-finder",
        handler: handlePendingUserFinderJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.BioStatsUpdate,
        path: "/internal/tasks/bio-stats-update",
        handler: handleUpdateBioStatsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.BioStatsGenerateReport,
        path: "/internal/tasks/bio-stats-generate-report",
        handler: handleGenerateBioStatisticsReportJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.EvaluatorReDoSChecker,
        path: "/internal/tasks/evaluator-redos-checker",
        handler: handleRedosCheckerJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ExternalSubmissionsQueue,
        path: "/internal/tasks/external-submissions-queue",
        handler: handleExternalSubmissionsQueueJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.UnprocessedSubmissionsHandler,
        path: "/internal/tasks/unprocessed-submissions-handler",
        handler: handleUnprocessedSubmissionsJobJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.SocialLinksStatistics,
        path: "/internal/tasks/social-links-statistics",
        handler: handleSocialLinksStatisticsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.UpdateSubmitterSuccessRate,
        path: "/internal/tasks/update-submitter-success-rate",
        handler: handleUpdateSubmitterSuccessRateJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.ProcessRenameQueue,
        path: "/internal/tasks/process-rename-queue",
        handler: handleProcessRenameQueueJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ControlSubredditJob.AsyncSummary,
        path: "/internal/tasks/handle-async-summary",
        handler: handleAsyncSummaryJob,
    },
];

const clientSubredditTaskRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.QueueReclassificationChanges,
        path: "/internal/tasks/queue-reclassification-changes",
        handler: handleQueueClassificationChangesJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.HandleClassificationChanges,
        path: "/internal/tasks/handle-classification-changes",
        handler: handleClassificationChangesJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.ClientSubAnnouncements,
        path: "/internal/tasks/client-sub-announcements",
        handler: handleClientSubAnnouncementsJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.RemoveUsersFromModqueueAfterBan,
        path: "/internal/tasks/remove-users-from-modqueue-after-ban",
        handler: handleModQueueRemovalJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.UpgradeNotifier,
        path: "/internal/tasks/upgrade-notifier",
        handler: handleUpgradeNotifier,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.NotifyModTeamOnDemod,
        path: "/internal/tasks/notify-mod-team-on-demod",
        handler: handleNotifyModTeamOnDemodJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.PermissionCheckEnqueue,
        path: "/internal/tasks/permission-check-enqueue",
        handler: handlePermissionCheckEnqueueJob,
    },
    {
        type: DevvitRouteType.Task,
        jobName: ClientSubredditJob.SendDailyDigest,
        path: "/internal/tasks/send-daily-digest",
        handler: handleDigestSummaryJob,
    },
];

export const taskRoutes: DevvitRouteDefinition = [
    ...universalTaskRoutes,
    ...controlSubredditTaskRoutes,
    ...clientSubredditTaskRoutes,
];
