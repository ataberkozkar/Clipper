/**
 * Local stand-in for Kick and Twitch OAuth.
 *
 * This environment has no Kick or Twitch OAuth application. Connecting a
 * platform asks for a channel name in the page and stores that name only.
 * No client secret, authorization code, or access token is created or kept.
 *
 * Replace this module with a real provider of the same shape:
 *
 *   authorize(platform) -> Promise<{ channel: string } | null>
 *   completeCallback(URLSearchParams) -> { platform, channel } | null
 *
 * `authorize` may redirect to Kick or Twitch. `completeCallback` runs on
 * the return visit: verify `state`, and only after a trusted exchange of
 * `code` return the channel name. Return null when the visit is not a
 * finished authorization. Do not return tokens to the page.
 *
 * Recognized return params, once a real provider reads them:
 *   oauth_platform, oauth_channel, oauth_state, code, state
 *
 * This stand-in returns null from completeCallback, so a query string
 * cannot link an account.
 */
export function createDevOAuthProvider(requestChannel) {
  return {
    id: "dev-stand-in",
    async authorize(platform) {
      const channel = await requestChannel(platform);
      if (typeof channel !== "string") return null;
      const trimmed = channel.trim();
      if (!trimmed) return null;
      return { channel: trimmed };
    },
    completeCallback() {
      return null;
    },
  };
}
