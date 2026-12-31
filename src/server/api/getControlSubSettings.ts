import { Context } from "hono";
import { getControlSubSettingsLastUpdatedTimestamp, getControlSubSettings } from "../core";

export const handleGetControlSubSettings = async (c: Context): Promise<Response> => {
    const sinceValue = c.req.query("since");

    if (sinceValue) {
        const sinceTimestamp = parseInt(sinceValue);
        if (!isNaN(sinceTimestamp)) {
            const lastUpdate = await getControlSubSettingsLastUpdatedTimestamp();
            if (lastUpdate && lastUpdate < sinceTimestamp) {
                return c.json({ updated: false }, 200);
            }
        }
    }

    const controlSubSettings = await getControlSubSettings();

    return c.json(controlSubSettings, 200);
};
