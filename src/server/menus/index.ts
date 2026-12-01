import { DevvitRouteDefinition, DevvitRouteType } from "devvit-routes-helper";
import { handlePostAndCommentMenu } from "./handlePostAndCommentMenu.js";

export const menuRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.Menu,
        path: "/internal/menu/report-user",
        handler: handlePostAndCommentMenu,
    },
];
