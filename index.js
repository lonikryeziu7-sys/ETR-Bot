
const {
  Client,
  GatewayIntentBits,
  Partials
} = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions
  ],
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction,
    Partials.User
  ]
});

// KONFIGURIMI ETR
const TOKEN = process.env.DISCORD_TOKEN;

const STAFF_ROLES = [
  "Staff",
  "Co Owner",
  "Founder"
];

const TARGET_ROLE = "ETR | 16ID";
const EMOJI = "☑️";

client.once("ready", () => {
  console.log(`ETR Bot online: ${client.user.tag}`);
});

client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;

  try {
    if (reaction.partial) await reaction.fetch();

    if (reaction.emoji.name !== EMOJI) return;

    const message = reaction.message;
    const guild = message.guild;

    if (!guild || !message.author) return;
    if (message.author.bot) return;

    const staff = await guild.members.fetch(user.id);

    const isStaff = staff.roles.cache.some(role =>
      STAFF_ROLES.includes(role.name)
    );

    if (!isStaff) return;

    const member = await guild.members.fetch(message.author.id);
    const role = guild.roles.cache.find(
      r => r.name === TARGET_ROLE
    );

    if (!role) {
      console.log("ETR | 16ID role not found!");
      return;
    }

    await member.roles.add(role);
    console.log(`Role added to ${member.user.tag}`);

  } catch (error) {
    console.error(error);
  }
});

client.on("messageReactionRemove", async (reaction, user) => {
  if (user.bot) return;

  try {
    if (reaction.partial) await reaction.fetch();

    if (reaction.emoji.name !== EMOJI) return;

    const message = reaction.message;
    const guild = message.guild;

    if (!guild || !message.author) return;
    if (message.author.bot) return;

    const staff = await guild.members.fetch(user.id);

    const isStaff = staff.roles.cache.some(role =>
      STAFF_ROLES.includes(role.name)
    );

    if (!isStaff) return;

    const member = await guild.members.fetch(message.author.id);
    const role = guild.roles.cache.find(
      r => r.name === TARGET_ROLE
    );

    if (role) await member.roles.remove(role);

  } catch (error) {
    console.error(error);
  }
});

client.login(TOKEN);
