import { User } from "@devvit/web/server";
import { T2 } from "@devvit/web/shared";

export interface UserSerialized {
    createdAt: number;
    commentKarma: number;
    displayName?: string;
    hasVerifiedEmail: boolean;
    id: T2;
    isAdmin: boolean;
    hasRedditPremium: boolean;
    isModerator: boolean;
    linkKarma: number;
    nsfw: boolean;
    username: string;
    about: string;
    isSuspended?: boolean;
}

export function getUserSerializedFromUser (user: User): UserSerialized {
    return {
        createdAt: user.createdAt.getTime(),
        commentKarma: user.commentKarma,
        hasVerifiedEmail: user.hasVerifiedEmail,
        id: user.id,
        isAdmin: user.isAdmin,
        hasRedditPremium: user.hasRedditPremium,
        isModerator: user.isModerator,
        linkKarma: user.linkKarma,
        nsfw: user.nsfw,
        username: user.username,
        displayName: user.displayName,
        about: user.about,
        isSuspended: false,
    };
}
