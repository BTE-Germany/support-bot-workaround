const Eris = require("eris");
const { BotError } = require("./BotError");

module.exports = function createBot(config) {
  const privileged = new Set(["guildMembers", "guildPresences", "messageContent"]);
  const intents = [
    "directMessages", // For core functionality
    "guildMessages", // For bot commands and mentions
    "guilds", // For core functionality
    "guildVoiceStates", // For member information in the thread header
    "guildMessageTyping", // For typing indicators
    "directMessageTyping", // For typing indicators

    ...config.extraIntents.filter(name => config.allowPrivilegedIntents || ! privileged.has(name)),
  ];

  if (! config.allowPrivilegedIntents) {
    console.warn("[WARN] Privileged intents disabled. Greetings, join/leave notifications and presence updates are off.");
    console.warn(`If Discord hides commands, mention the bot first, e.g. @Bot ${config.prefix}r Hello`);
  } else if (config.enableGreeting || config.notifyOnMainServerJoin || config.notifyOnMainServerLeave) {
    intents.push("guildMembers");
  }

  const bot = new Eris.Client(config.token, {
    restMode: true,
    intents: Array.from(new Set(intents)),
    allowedMentions: {
      everyone: false,
      roles: false,
      users: false,
    },
  });

  // Eris 0.14 dispatches message events for channels such as voice chat
  // without creating a message cache. rawWS runs before Shard.wsEvent.
  bot.on("rawWS", packet => {
    if (! packet.t || ! packet.t.startsWith("MESSAGE_") || ! packet.d.channel_id) return;

    const channel = bot.getChannel(packet.d.channel_id);
    if (channel && ! channel.messages) {
      channel.messages = new Eris.Collection(Eris.Message, bot.options.messageLimit);
    }
  });

  // Discord delivers the text of direct mentions even without Message Content.
  // Normalize inbox commands before the command, snippet and alwaysReply handlers run.
  bot.on("messageCreate", msg => {
    if (! msg.channel.guild || msg.channel.guild.id !== config.inboxServerId || msg.author.bot) return;
    const match = /^<@!?(\d+)>\s+/.exec(msg.content);
    if (! match || match[1] !== bot.user.id) return;
    const command = msg.content.slice(match[0].length);
    if ([config.prefix, config.snippetPrefix, config.snippetPrefixAnon].some(prefix => prefix && command.startsWith(prefix))) {
      msg.content = command;
    }
  });

  // Eris handles these internally
  const SAFE_TO_IGNORE_ERROR_CODES = [
    1001, // "CloudFlare WebSocket proxy restarting"
    1006, // "Connection reset by peer"
    "ECONNRESET", // Pretty much the same as above
  ];

  bot.on("error", err => {
    if (SAFE_TO_IGNORE_ERROR_CODES.includes(err.code)) {
      return;
    }

    if (err.code === 4014) {
      const requested = [];
      if (intents.includes("guildMembers")) requested.push("Server Members Intent");
      if (intents.includes("guildPresences")) requested.push("Presence Intent");
      throw new BotError([
        "Discord rejected the requested gateway intents (4014).",
        "Open https://discord.com/developers/applications and select the application for this bot token.",
        requested.length
          ? `Under Bot > Privileged Gateway Intents, check access for ${requested.join(" and ")}.`
          : "Review the application's privileged gateway intents.",
        "To run without privileged intents, set allowPrivilegedIntents = false and restart.",
      ].join("\n"));
    }

    throw err;
  });

  return bot;
};
