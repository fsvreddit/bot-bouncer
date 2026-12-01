import { DevvitRouteDefinition, DevvitRouteType } from "devvit-routes-helper";
import { handleSelectFieldHasOptionChosen } from "./selectFieldHasOptionChosen.js";

export const validatorRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.SettingsValidator,
        path: "/internal/validators/select-field-has-option-chosen",
        handler: handleSelectFieldHasOptionChosen,
    },
];
