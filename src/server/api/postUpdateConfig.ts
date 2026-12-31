import { scheduler } from "@devvit/web/server";
import { Context } from "hono";
import { validateAndSaveAppealConfig } from "../core/controlSubCore/modmail";
import { haveEvaluatorVariablesChanged } from "../core/userEvaluation";
import { UpdateEvaluatorVariablesEventData } from "../tasks";
import { ControlSubredditJob, validateControlSubConfigChange } from "../core";

async function handleEvaluatorVariableUpdate () {
    if (!await haveEvaluatorVariablesChanged()) {
        return;
    }

    await scheduler.runJob<UpdateEvaluatorVariablesEventData>({
        name: ControlSubredditJob.UpdateEvaluatorVariables,
        data: {
            jobGuid: crypto.randomUUID(),
            updateExtraVariables: false,
        },
        runAt: new Date(),
    });
}

export const handlePostUpdateConfig = async (c: Context): Promise<Response> => {
    await Promise.all([
        handleEvaluatorVariableUpdate(),
        validateAndSaveAppealConfig(),
        validateControlSubConfigChange(),
    ]);

    return c.json({ success: true }, 200);
};
