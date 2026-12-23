const assert = require("assert").strict;

// Use the normal config loader with an offline fixture and isolate all database writes.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("MM_")) delete process.env[name];
}
process.argv.push("--config", "test/offline.ini");
const config = require("../src/cfg");
assert.equal(config.allowPrivilegedIntents, false);
assert.equal(config.dbType, "sqlite");
assert.equal(config.sqliteOptions.filename, ":memory:");
const bot = require("../src/bot");
const knex = require("../src/knex");
const threads = require("../src/data/threads");
const Thread = require("../src/data/Thread");

async function testThreads() {
  await knex.migrate.latest();
  const guild = {
    id: config.inboxServerId, ownerID: "30",
    members: new Map([["20", { nick: "stale" }]]),
    roles: new Map(),
    createChannel: async name => ({ id: name }),
  };
  bot.guilds.set(guild.id, guild);
  let header;
  Thread.prototype.postSystemMessage = async content => {
    header = content;
    return {};
  };
  bot.getRESTGuildMember = async (guildId, userId) => {
    assert.equal(guildId, guild.id);
    if (userId === "20") return { nick: "current", joinedAt: Date.now(), roles: [] };
    throw Object.assign(new Error("Unknown Member"), { code: 10007 });
  };
  for (const id of ["20", "21"]) {
    const user = { id, username: "test" + id, discriminator: "0", createdAt: Date.now() };
    const thread = await threads.createNewThreadForUser(user, { quiet: true });
    assert(thread);
    assert(header.includes(user.username));
    assert(header.includes(id === "20" ? "current" : "Server membership:** unavailable"));
  }

  // Exercise the real command parser and staff checks without sending a Discord DM.
  bot.user = { id: "99" };
  const commands = require("../src/commands").createCommandManager(bot);
  require("../src/modules/reply")({ commands, config });
  const replies = [];
  Thread.prototype.replyToUser = async function(member, text) {
    replies.push([this.user_id, member.id, text]);
    return false;
  };
  for (const id of ["31", "30"]) {
    const msg = {
      channel: { guild, id: "test20-0" }, author: { id }, attachments: [],
      member: { id, guild, permission: { has: () => false } },
      content: "<@99> !r Hello",
    };
    for (const listener of bot.listeners("messageCreate")) await listener(msg);
  }
  assert.deepEqual(replies, [["20", "30", "Hello"]]);
}

testThreads().catch(err => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => knex.destroy());
