import assert from "node:assert/strict";
import test from "node:test";
import {
  accountRequest,
  authErrorMessage,
  connectControl,
  readReturn,
  unconfiguredLabel,
  viewModel,
} from "./auth-client.js";

test("unconfigured connect buttons name the platform and do not start a login", () => {
  for (const platform of ["google", "kick", "twitch"]) {
    const control = connectControl(platform, { configured: false, signedIn: true });
    assert.equal(control.disabled, true);
    assert.equal(control.state, "unconfigured");
    assert.equal(control.text, unconfiguredLabel(platform));
    assert.equal(control.text.includes("henüz yapılandırılmadı"), true);
    assert.equal("channel" in control, false);
  }
});

test("Kick and Twitch wait for Google, then offer that platform's login", () => {
  const needsGoogle = connectControl("kick", { configured: true, signedIn: false });
  assert.equal(needsGoogle.disabled, true);
  assert.equal(needsGoogle.state, "needs-google");
  assert.equal(needsGoogle.text, "Önce Google ile giriş yap");

  const kick = connectControl("kick", { configured: true, signedIn: true });
  assert.equal(kick.disabled, false);
  assert.equal(kick.text, "Kick ile bağlan");
  const twitch = connectControl("twitch", { configured: true, signedIn: true });
  assert.equal(twitch.text, "Twitch ile bağlan");
  const google = connectControl("google", { configured: true, signedIn: false });
  assert.equal(google.text, "Google ile giriş yap");
});

test("a typed channel is not a connection when nobody is signed in", () => {
  const view = viewModel({
    signedIn: false,
    channel: "berkanlol",
    oauth_channel: "berkanlol",
    access_token: "invented-token",
    refresh_token: "invented-refresh",
    accounts: {
      kick: {
        channel: "berkanlol",
        assignees: ["efe"],
        clipMode: "everyone",
        access_token: "invented-token",
      },
    },
  });
  assert.equal(view.signedIn, false);
  assert.equal(view.google, null);
  assert.equal(view.accounts.kick.channel, null);
  assert.deepEqual(view.accounts.kick.assignees, []);
  assert.equal(view.accounts.twitch.channel, null);
  assert.equal(JSON.stringify(view).includes("invented-token"), false);
  assert.equal(JSON.stringify(view).includes("invented-refresh"), false);
});

test("a signed-in view keeps the session channel and drops token fields", () => {
  const view = viewModel({
    ok: true,
    signedIn: true,
    google: { name: "Ada Kaya", email: "ada@example.com", sub: "secret-sub" },
    providers: {
      google: { configured: true },
      kick: { configured: true },
      twitch: { configured: false },
    },
    channel: "typed_name",
    access_token: "invented-token",
    accounts: {
      kick: { channel: "@BerkanLol", assignees: ["Efe"], clipMode: "everyone", access_token: "invented-token" },
      twitch: { channel: "no spaces" },
    },
  });
  assert.equal(view.signedIn, true);
  assert.equal(view.google.name, "Ada Kaya");
  assert.equal(view.google.email, "ada@example.com");
  assert.equal("sub" in view.google, false);
  assert.equal(view.accounts.kick.channel, "berkanlol");
  assert.deepEqual(view.accounts.kick.assignees, ["efe"]);
  assert.equal(view.accounts.kick.clipMode, "everyone");
  assert.equal(view.accounts.twitch.channel, null);
  assert.equal(view.providers.twitch.configured, false);
  assert.equal(JSON.stringify(view).includes("invented-token"), false);
  assert.equal(JSON.stringify(view).includes("secret-sub"), false);
  assert.equal(JSON.stringify(view).includes("typed_name"), false);
});

test("return params ignore a channel query and unknown provider errors", () => {
  const params = new URLSearchParams(
    "auth_linked=kick&oauth_channel=berkanlol&code=secret&channel=berkanlol",
  );
  assert.deepEqual(readReturn(params), { linked: "kick", error: null });

  const failed = new URLSearchParams("auth_error=access_denied_berkanlol&auth_linked=kick&channel=berkanlol");
  assert.equal(readReturn(failed).linked, null);
  assert.equal(readReturn(failed).error, "exchange");
  assert.equal(authErrorMessage(readReturn(failed).error).includes("berkanlol"), false);
  assert.equal(authErrorMessage("profile"), "Profil okunamadı. Kanal bağlanmadı.");
});

test("account edits cannot smuggle a channel name", () => {
  assert.deepEqual(
    accountRequest({
      op: "connect",
      platform: "kick",
      channel: "berkanlol",
      name: "efe",
      access_token: "invented-token",
    }),
    {},
  );
  assert.deepEqual(
    accountRequest({ op: "add", platform: "kick", name: "efe", channel: "berkanlol", mode: "everyone" }),
    { op: "add", platform: "kick", name: "efe" },
  );
  assert.equal("channel" in accountRequest({ op: "add", platform: "twitch", name: "ada", channel: "x" }), false);
});
