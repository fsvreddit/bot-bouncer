import { DevvitRouteDefinition, DevvitRouteType } from "devvit-routes-helper";
import { FormName } from "../core/types.js";
import { handleReportForm, handleQueryForm } from "./handleClientSubForm.js";
import { handleControlSubForm, handleControlSubQuerySubmissionForm, handleShowCurrentEvaluationResultsForm } from "./handleControlSubForm.js";

export const formRoutes: DevvitRouteDefinition = [
    {
        type: DevvitRouteType.Form,
        formName: FormName.ClientSubReportUser,
        path: "/internal/forms/client-sub-report-user",
        handler: handleReportForm,
    },
    {
        type: DevvitRouteType.Form,
        formName: FormName.ClientSubQueryUser,
        path: "/internal/forms/client-sub-query-user",
        handler: handleQueryForm,
    },
    {
        type: DevvitRouteType.Form,
        formName: FormName.ControlSubForm,
        path: "/internal/forms/control-sub-form",
        handler: handleControlSubForm,
    },
    {
        type: DevvitRouteType.Form,
        formName: FormName.ControlSubQuerySubmissionForm,
        path: "/internal/forms/control-sub-query-submission-form",
        handler: handleControlSubQuerySubmissionForm,
    },
    {
        type: DevvitRouteType.Form,
        formName: FormName.ShowCurrentEvaluationForm,
        path: "/internal/forms/show-current-evaluation-form",
        handler: handleShowCurrentEvaluationResultsForm,
    },
];
