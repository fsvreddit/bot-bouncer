import { DevvitRouteDefinition, DevvitRouteType } from "devvit-routes-helper";
import { handlePostExternalSubmissions } from "./postExternalSubmissions.js";
import { handleGetUserDetails } from "./getUserDetails.js";
import { handlePostAccountForReview } from "./postAccountForReview.js";
import { handleGetEvaluatorVariables } from "./getEvaluatorVariables.js";
import { handlePostAccountsForEvaluation } from "./postAccountsForEvaluation.js";
import { handlePostSetCleanup } from "./postSetCleanup.js";
import { handlePostUpdateStats } from "./postUpdateStats.js";
import { handlePostAutoSubsList } from "./autoSubsList.js";
import { handleGetAutoSubsList } from "./autoSubsList.js";
import { handleGetRecentContentForUser } from "./getRecentContentForUser.js";
import { handlePostWikiPageUpdate } from "./postWikiPageUpdate.js";
import { handlePostUpdateConfig } from "./postUpdateConfig.js";
import { handleGetControlSubSettings } from "./getControlSubSettings.js";

export const externalEndpointRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/external-submission",
        handler: handlePostExternalSubmissions,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "GET",
        path: "/external/user-details",
        handler: handleGetUserDetails,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "GET",
        path: "/external/evaluator-variables",
        handler: handleGetEvaluatorVariables,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/accounts-for-evaluation",
        handler: handlePostAccountsForEvaluation,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/set-cleanup",
        handler: handlePostSetCleanup,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/update-stats",
        handler: handlePostUpdateStats,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/wiki-page-update",
        handler: handlePostWikiPageUpdate,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/account-for-review",
        handler: handlePostAccountForReview,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "GET",
        path: "/external/auto-subs-list",
        handler: handleGetAutoSubsList,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/auto-subs-list",
        handler: handlePostAutoSubsList,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "GET",
        path: "/external/recent-content-for-user",
        handler: handleGetRecentContentForUser,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "POST",
        path: "/external/update-config",
        handler: handlePostUpdateConfig,
    },
    {
        type: DevvitRouteType.ExternalEndpoint,
        method: "GET",
        path: "/external/control-sub-settings",
        handler: handleGetControlSubSettings,
    },
];
