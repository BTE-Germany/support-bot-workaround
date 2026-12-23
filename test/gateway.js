const assert = require("assert").strict;
const Eris = require("eris");
const createBot = require("../src/createBot");

const config = {
  token: "offline", inboxServerId: "1", prefix: "!", snippetPrefix: "!!", snippetPrefixAnon: "!!!",
  enableGreeting: true, notifyOnMainServerJoin: true, notifyOnMainServerLeave: true,
  extraIntents: ["guildMembers", "guildPresences", "messageContent", "guildMessageReactions"],
};
const bot = createBot(config);
const shard = new Eris.Shard(0, bot);
const guild = { id: "1", channels: new Map(), members: new Map() };
bot.guilds.set(guild.id, guild);

function voiceChannel(id) {
  const channel = new Eris.VoiceChannel({ id, guild_id: guild.id, name: "voice", type: 2 }, bot);
  guild.channels.set(id, channel);
  bot.channelGuildMap[id] = guild.id;
  return channel;
}

function dispatch(channel, type, data) {
  shard.onPacket({ op: 0, t: type, d: { channel_id: channel.id, id: "10", mentions: [], mention_roles: [], ...data } });
}

// An edit or deletion may be the first event seen after connecting.
dispatch(voiceChannel("2"), "MESSAGE_UPDATE", { content: "edited" });
dispatch(voiceChannel("3"), "MESSAGE_DELETE");
dispatch(voiceChannel("4"), "MESSAGE_DELETE_BULK", { ids: ["10"] });

const voice = voiceChannel("5");
dispatch(voice, "MESSAGE_CREATE", {
  author: { id: "20", username: "test", discriminator: "0" },
  content: "original",
  timestamp: "2026-01-01T00:00:00Z",
});
const message = voice.messages.get("10");
assert(message instanceof Eris.Message);
dispatch(voice, "MESSAGE_UPDATE", { content: "edited" });
assert.equal(message.content, "edited");
dispatch(voice, "MESSAGE_DELETE");
assert.equal(voice.messages.size, 0);

const dm = new Eris.PrivateChannel({ id: "6", type: 1, recipients: [{ id: "20" }] }, bot);
bot.privateChannels.set(dm.id, dm);
const cache = dm.messages;
dispatch(dm, "MESSAGE_DELETE");
assert.equal(dm.messages, cache);

// Check the actual IDENTIFY payload, including an old config requesting privileged extras.
const { guildMembers, guildPresences, directMessages, guildMessages, guildMessageReactions } = Eris.Constants.Intents;
let sentIntents;
shard.sendWS = (op, payload) => {
  assert.equal(op, Eris.Constants.GatewayOPCodes.IDENTIFY);
  sentIntents = payload.intents;
};
shard.identify();
assert.equal(sentIntents & (guildMembers | guildPresences | (1 << 15)), 0);
assert(sentIntents & directMessages);
assert(sentIntents & guildMessages);
assert(sentIntents & guildMessageReactions);

bot.user = { id: "99" };
function contentAfterDispatch(content, channel = voice) {
  const msg = { content, channel, author: { bot: false } };
  bot.emit("messageCreate", msg);
  return msg.content;
}
assert.equal(contentAfterDispatch("<@99> !r Hello"), "!r Hello");
assert.equal(contentAfterDispatch("<@!99> !!faq"), "!!faq");
assert.equal(contentAfterDispatch("<@98> !close"), "<@98> !close");
assert.equal(contentAfterDispatch("<@99> !close", dm), "<@99> !close");
assert.equal(contentAfterDispatch("<@99> hello"), "<@99> hello");

const optIn = { token: "offline", allowPrivilegedIntents: true, extraIntents: [] };
assert.equal(createBot(optIn).options.intents & guildMembers, 0);
for (const option of ["enableGreeting", "notifyOnMainServerJoin", "notifyOnMainServerLeave"]) {
  assert(createBot({ ...optIn, [option]: true }).options.intents & guildMembers);
}
const pluginBot = createBot({ ...optIn, extraIntents: ["guildMembers", "guildPresences"] });
assert(pluginBot.options.intents & guildMembers);
assert.throws(() => pluginBot.emit("error", { code: 4014 }), /Server Members Intent and Presence Intent/);
assert.throws(() => bot.emit("error", new Error("unrelated")), /unrelated/);
