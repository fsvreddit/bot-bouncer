import { DevvitRouteDefinition, DevvitRouteType } from "devvit-routes-helper";
import { onAppInstall } from "./onAppInstall.js";
import { onAppUpgrade } from "./onAppUpgrade.js";
import { onCommentCreate } from "./onCommentCreate.js";
import { onCommentUpdate } from "./onCommentUpdate.js";
import { onModAction } from "./onModAction.js";
import { onModMail } from "./onModMail.js";
import { onPostCreate } from "./onPostCreate.js";
import { onPostDelete } from "./onPostDelete.js";
import { onPostUpdate } from "./onPostUpdate.js";
import { onPostFlairUpdate } from "./onPostFlairUpdate.js";

export const triggerRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onAppInstall",
        path: "/internal/triggers/on-app-install",
        handler: onAppInstall,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onAppUpgrade",
        path: "/internal/triggers/on-app-upgrade",
        handler: onAppUpgrade,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onCommentCreate",
        path: "/internal/triggers/on-comment-create",
        handler: onCommentCreate,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onCommentUpdate",
        path: "/internal/triggers/on-comment-update",
        handler: onCommentUpdate,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onModAction",
        path: "/internal/triggers/on-mod-action",
        handler: onModAction,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onModMail",
        path: "/internal/triggers/on-modmail",
        handler: onModMail,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onPostCreate",
        path: "/internal/triggers/on-post-create",
        handler: onPostCreate,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onPostDelete",
        path: "/internal/triggers/on-post-delete",
        handler: onPostDelete,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onPostUpdate",
        path: "/internal/triggers/on-post-update",
        handler: onPostUpdate,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onPostFlairUpdate",
        path: "/internal/triggers/on-post-flair-update",
        handler: onPostFlairUpdate,
    },
];
