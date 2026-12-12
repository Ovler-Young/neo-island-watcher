import type { CommandDefinition } from "../types.ts";
import { fetchThread } from "./common/fetch-thread.ts";
import { createStatusUpdater } from "./common/status-updater.ts";
import { deliverSingleEpubs } from "./get-all.ts";

export const epub: CommandDefinition = {
	name: "epub",
	description: "Get thread as EPUB (filtered & all)",
	guards: [],
	handler: async ({ ctx }) => {
		const result = await fetchThread(ctx, "Generating EPUB for");
		if (!result) return;

		const { statusMsg } = result;
		const chatId = ctx.chat?.id;
		if (!chatId) return undefined;

		const updater = createStatusUpdater(ctx.api, chatId, statusMsg);

		try {
			await deliverSingleEpubs(ctx, result, updater, "not_requested");

			await updater?.delete();
		} catch (error) {
			console.error("Error in epub command:", error);
			await ctx.reply("❌ Error generating EPUB.");
			await updater?.delete();
		}
		return undefined;
	},
};
