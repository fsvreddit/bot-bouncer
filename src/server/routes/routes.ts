import { DevvitRouteDefinition } from "devvit-routes-helper";
import { externalEndpointRoutes } from "../api";
import { triggerRoutes } from "../triggers";
import { validatorRoutes } from "../validators";
import { taskRoutes } from "../tasks";
import { menuRoutes } from "../menus";
import { formRoutes } from "../forms";

export const routes: DevvitRouteDefinition = [
    ...externalEndpointRoutes,
    ...triggerRoutes,
    ...validatorRoutes,
    ...taskRoutes,
    ...menuRoutes,
    ...formRoutes,
];
