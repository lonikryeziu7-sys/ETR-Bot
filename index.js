require("dotenv").config();
const fs = require("fs");
const path = require("path");
const http = require("http");
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionsBitField,
} = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

const PREFIX = "!";
const CONFIG_PATH = path.join(__dirname, "scrim-config.json");

// Circled number emojis 1..24
const CIRCLED_NUMBERS = [
  "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩",
  "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
  "㉑", "㉒", "㉓", "㉔",
];

// Bold Sans-Serif Unicode map for confirmed team letters
const BOLD_SANS_MAP = {
  A: "𝗔", B: "𝗕", C: "𝗖", D: "𝗗", E: "𝗘", F: "𝗙", G: "𝗚", H: "𝗛", I: "𝗜",
  J: "𝗝", K: "𝗞", L: "𝗟", M: "𝗠", N: "𝗡", O: "𝗢", P: "𝗣", Q: "𝗤", R: "𝗥",
  S: "𝗦", T: "𝗧", U: "𝗨", V: "𝗩", W: "𝗪", X: "𝗫", Y: "𝗬", Z: "𝗭",
  a: "𝗮", b: "𝗯", c: "𝗰", d: "𝗱", e: "𝗲", f: "𝗳", g: "𝗴", h: "𝗵", i: "𝗶",
  j: "𝗷", k: "𝗸", l: "𝗹", m: "𝗺", n: "𝗻", o: "𝗼", p: "𝗽", q: "𝗾", r: "𝗿",
  s: "𝘀", t: "𝘁", u: "𝘂", v: "𝘃", w: "𝘄", x: "𝘅", y: "𝘆", z: "𝘇",
  0: "𝟬", 1: "𝟭", 2: "𝟮", 3: "𝟯", 4: "𝟰", 5: "𝟱", 6: "𝟲", 7: "𝟳", 8: "𝟴", 9: "𝟵",
};

function toConfirmedStyle(text) {
  if (!text) return "";
  const transformed = Array.from(text)
    .map((ch) => BOLD_SANS_MAP[ch] || ch)
    .join("");
  return `**${transformed}** ✅`;
}

function getSlotEmoji(num) {
  if (num >= 1 && num <= CIRCLED_NUMBERS.length) {
    return CIRCLED_NUMBERS[num - 1];
  }
  return `**${num}.**`;
}

function buildEmptySlots(maxSlots) {
  const slots = [];
  for (let i = 1; i <= maxSlots; i++) {
    slots.push({
      slot: i,
      team: "",
      tag: "",
      userId: "",
      confirmed: false,
    });
  }
  return slots;
}

function isValidTimeHHMM(val) {
  if (typeof val !== "string") return false;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(val.trim());
}

function isValidTimeZone(tz) {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function getCurrentHHMMInTimeZone(tz) {
  const safeTz = isValidTimeZone(tz) ? tz.trim() : "UTC";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

function isWithinScheduleWindow(openTime, closeTime, tz) {
  const hasOpen = isValidTimeHHMM(openTime);
  const hasClose = isValidTimeHHMM(closeTime);
  if (!hasOpen && !hasClose) return null;

  const now = getCurrentHHMMInTimeZone(tz);
  const o = hasOpen ? openTime.trim() : "00:00";
  const c = hasClose ? closeTime.trim() : "23:59";

  if (o === c) return true;
  if (o < c) return now >= o && now < c;
  return now >= o || now < c;
}

function normalizeConfig(raw) {
  const maxSlots =
    Number.isInteger(raw.maxSlots) && raw.maxSlots >= 1 && raw.maxSlots <= 100
      ? raw.maxSlots
      : 24;

  let slots = Array.isArray(raw.slots) ? raw.slots.slice(0, maxSlots) : [];
  if (slots.length < maxSlots) {
    for (let i = slots.length + 1; i <= maxSlots; i++) {
      slots.push({ slot: i, team: "", tag: "", userId: "", confirmed: false });
    }
  }
  slots = slots.map((s, idx) => ({
    slot: idx + 1,
    team: typeof s?.team === "string" ? s.team : "",
    tag: typeof s?.tag === "string" ? s.tag : "",
    userId: typeof s?.userId === "string" ? s.userId : "",
    confirmed: Boolean(s?.confirmed),
  }));

  const waitlist = Array.isArray(raw.waitlist)
    ? raw.waitlist
        .filter((w) => w && (w.team || w.userId))
        .map((w) => ({
          team: typeof w.team === "string" ? w.team : "",
          tag: typeof w.tag === "string" ? w.tag : "",
          userId: typeof w.userId === "string" ? w.userId : "",
        }))
    : [];

  const acceptedCount = slots.filter((s) => Boolean(s.team || s.userId)).length;

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    waitlistEnabled:
      typeof raw.waitlistEnabled === "boolean" ? raw.waitlistEnabled : true,
    openTime:
      typeof raw.openTime === "string" && isValidTimeHHMM(raw.openTime)
        ? raw.openTime.trim()
        : "",
    closeTime:
      typeof raw.closeTime === "string" && isValidTimeHHMM(raw.closeTime)
        ? raw.closeTime.trim()
        : "",
    timezone:
      typeof raw.timezone === "string" && isValidTimeZone(raw.timezone)
        ? raw.timezone.trim()
        : "Europe/Berlin",
    title:
      typeof raw.title === "string" && raw.title.trim()
        ? raw.title.trim()
        : "Scrims",
    maxSlots,
    acceptedCount,
    roleId: typeof raw.roleId === "string" ? raw.roleId.trim() : "",
    staffChannelId:
      typeof raw.staffChannelId === "string" ? raw.staffChannelId.trim() : "",
    slotsChannelId:
      typeof raw.slotsChannelId === "string" ? raw.slotsChannelId.trim() : "",
    slotsMessageId:
      typeof raw.slotsMessageId === "string" ? raw.slotsMessageId.trim() : "",
    confirmActive: Boolean(raw.confirmActive),
    confirmDeadline:
      typeof raw.confirmDeadline === "number" ? raw.confirmDeadline : 0,
    confirmMinutes:
      typeof raw.confirmMinutes === "number" && raw.confirmMinutes > 0
        ? raw.confirmMinutes
        : 15,
    slots,
    waitlist,
  };
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    const defaultConfig = normalizeConfig({
      enabled: true,
      waitlistEnabled: true,
      openTime: "",
      closeTime: "",
      timezone: "Europe/Berlin",
      title: "Scrims",
      maxSlots: 24,
      roleId: "",
      staffChannelId: "",
      slotsChannelId: "",
      slotsMessageId: "",
      confirmActive: false,
      confirmDeadline: 0,
      confirmMinutes: 15,
      slots: buildEmptySlots(24),
      waitlist: [],
    });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2));
    return defaultConfig;
  }
  const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  const normalized = normalizeConfig(parsed);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(normalized, null, 2));
  return normalized;
}

function saveConfig(cfg) {
  const normalized = normalizeConfig(cfg);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(normalized, null, 2));
  return normalized;
}

function formatScheduleLabel(cfg) {
  if (!cfg.openTime && !cfg.closeTime) {
    return "Manual (No schedule set)";
  }
  return `${cfg.openTime || "00:00"} – ${cfg.closeTime || "23:59"} (${cfg.timezone})`;
}

async function removeScrimRoleById(guild, userId, roleId) {
  if (!guild || !userId || !roleId) return false;
  const role = guild.roles.cache.get(roleId);
  if (!role) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;
  if (!member.roles.cache.has(role.id)) return true;
  await member.roles.remove(role).catch(() => {});
  return true;
}

function formatSlotEntryText(s) {
  const rawLabel = s.tag
    ? `[${s.tag.replace(/^\[|\]$/g, "")}] ${s.team}`.trim()
    : s.team;
  const displayTeam = s.confirmed ? toConfirmedStyle(rawLabel) : rawLabel;
  const userPart = s.userId ? `<@${s.userId}>` : "";
  return `${displayTeam} ${userPart}`.trim();
}

// Plain-text slots list (NO embed)
function buildSlotsPlainMessage(cfg) {
  const lines = [`__**${cfg.title} ${cfg.maxSlots} SLOT**__`, ""];

  for (const s of cfg.slots) {
    const emoji = getSlotEmoji(s.slot);
    if (s.team || s.userId) {
      lines.push(`${emoji} ${formatSlotEntryText(s)}`);
    } else {
      lines.push(`${emoji} -`);
    }
  }

  if (cfg.waitlistEnabled) {
    lines.push("");
    lines.push("__**WAITLIST**__");
    if (cfg.waitlist.length === 0) {
      lines.push("-");
    } else {
      cfg.waitlist.forEach((w, i) => {
        const rawLabel = w.tag
          ? `[${w.tag.replace(/^\[|\]$/g, "")}] ${w.team}`.trim()
          : w.team;
        const userPart = w.userId ? `<@${w.userId}>` : "";
        lines.push(`${i + 1}. ${rawLabel} ${userPart}`.trim());
      });
    }
  }

  return lines.join("\n").slice(0, 2000);
}

async function syncSlotsBoard(guild, cfg, fallbackChannel = null) {
  const targetChannel =
    (cfg.slotsChannelId &&
      (guild.channels.cache.get(cfg.slotsChannelId) ||
        (await guild.channels.fetch(cfg.slotsChannelId).catch(() => null)))) ||
    fallbackChannel;

  if (!targetChannel) return cfg;

  const content = buildSlotsPlainMessage(cfg);

  if (cfg.slotsMessageId) {
    const existingMsg = await targetChannel.messages
      .fetch(cfg.slotsMessageId)
      .catch(() => null);
    if (existingMsg) {
      await existingMsg.edit({ content, embeds: [] }).catch(() => {});
      return cfg;
    }
  }

  const sent = await targetChannel.send({ content });
  cfg.slotsMessageId = sent.id;
  return saveConfig(cfg);
}

function buildConfigEmbed(cfg) {
  const roleText = cfg.roleId
    ? `<@&${cfg.roleId}> (\`${cfg.roleId}\`)`
    : "Not set";
  const staffChannelText = cfg.staffChannelId
    ? `<#${cfg.staffChannelId}> (\`${cfg.staffChannelId}\`)`
    : "Current channel";
  const slotsChannelText = cfg.slotsChannelId
    ? `<#${cfg.slotsChannelId}> (\`${cfg.slotsChannelId}\`)`
    : "Current channel";

  const confirmStatus = cfg.confirmActive
    ? `🟢 Active (until <t:${Math.floor(cfg.confirmDeadline / 1000)}:t>)`
    : `⚪ Inactive (${cfg.confirmMinutes}m default)`;

  return new EmbedBuilder()
    .setTitle("⚙️ Scrims Configuration Panel")
    .setDescription(
      "Register format: `%register` + **Team Name** + **Team Tag** + **@manager**."
    )
    .addFields(
      { name: "Scrim Title", value: `**${cfg.title}**`, inline: true },
      {
        name: "Slots",
        value: `**${cfg.acceptedCount} / ${cfg.maxSlots}**`,
        inline: true,
      },
      {
        name: "Registrations",
        value: cfg.enabled ? "🟢 Open" : "🔴 Closed",
        inline: true,
      },
      {
        name: "Waitlist Mode",
        value: cfg.waitlistEnabled
          ? `✅ Enabled (${cfg.waitlist.length})`
          : "⛔ Disabled",
        inline: true,
      },
      {
        name: "Confirmation Timer",
        value: confirmStatus,
        inline: true,
      },
      {
        name: "Scheduled Window",
        value: formatScheduleLabel(cfg),
        inline: true,
      },
      { name: "Accepted Role ID", value: roleText, inline: false },
      { name: "Staff Channel", value: staffChannelText, inline: false },
      { name: "Slots List Channel", value: slotsChannelText, inline: false }
    )
    .setColor(0x5865f2);
}

function buildConfigRows(cfg) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("scrim_cfg_modal")
      .setLabel("Configure Scrim & Role")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("scrim_schedule_modal")
      .setLabel("Schedule Time")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("scrim_toggle")
      .setLabel(cfg.enabled ? "Close Registrations" : "Open Registrations")
      .setStyle(cfg.enabled ? ButtonStyle.Danger : ButtonStyle.Success)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("scrim_start_confirm")
      .setLabel("Start Slot Confirm")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("scrim_waitlist_toggle")
      .setLabel(cfg.waitlistEnabled ? "Disable Waitlist" : "Enable Waitlist")
      .setStyle(cfg.waitlistEnabled ? ButtonStyle.Secondary : ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("scrim_reset_slots")
      .setLabel("Reset Slots")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("scrim_post_slots_board")
      .setLabel("Publish / Refresh Slots")
      .setStyle(ButtonStyle.Success)
  );

  return [row1, row2];
}

function buildConfirmActionRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("slot_confirm_yes")
      .setLabel("✅ Confirm Slot")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("slot_confirm_cancel")
      .setLabel("❌ Cancel & Remove Role")
      .setStyle(ButtonStyle.Danger)
  );
}

async function startConfirmationPhase(guild, channel, minutes = 15) {
  let cfg = loadConfig();
  const safeMins =
    Number.isFinite(minutes) && minutes >= 1 && minutes <= 240 ? minutes : 15;
  cfg.confirmActive = true;
  cfg.confirmMinutes = safeMins;
  cfg.confirmDeadline = Date.now() + safeMins * 60 * 1000;
  cfg = saveConfig(cfg);

  const targetChannel =
    (cfg.slotsChannelId &&
      (guild.channels.cache.get(cfg.slotsChannelId) ||
        (await guild.channels.fetch(cfg.slotsChannelId).catch(() => null)))) ||
    channel;

  const unixDeadline = Math.floor(cfg.confirmDeadline / 1000);
  await targetChannel.send({
    content:
      `⏳ **SLOT CONFIRMATION STARTED** (${safeMins} min — deadline <t:${unixDeadline}:R>)\n` +
      `Claimed teams must click **✅ Confirm Slot** to keep their spot and change their team text style.\n` +
      `Teams that click **❌ Cancel & Remove Role** or do not confirm in time will lose their slot and have their role removed.`,
    components: [buildConfirmActionRow()],
  });

  return cfg;
}

async function expireUnconfirmedSlots() {
  let cfg = loadConfig();
  if (!cfg.confirmActive || !cfg.confirmDeadline) return;
  if (Date.now() < cfg.confirmDeadline) return;

  let changed = false;
  for (const s of cfg.slots) {
    if ((s.team || s.userId) && !s.confirmed) {
      for (const guild of client.guilds.cache.values()) {
        if (s.userId && cfg.roleId) {
          await removeScrimRoleById(guild, s.userId, cfg.roleId);
        }
      }
      s.team = "";
      s.tag = "";
      s.userId = "";
      s.confirmed = false;
      changed = true;
    }
  }

  cfg.confirmActive = false;
  cfg.confirmDeadline = 0;
  cfg = saveConfig(cfg);

  if (changed) {
    for (const guild of client.guilds.cache.values()) {
      cfg = await syncSlotsBoard(guild, cfg, null);
    }
    console.log(
      "[Confirm] Confirmation window expired: unconfirmed slots cleared and roles removed."
    );
  }
}

async function runScheduledCheck() {
  let cfg = loadConfig();
  const windowState = isWithinScheduleWindow(
    cfg.openTime,
    cfg.closeTime,
    cfg.timezone
  );
  if (windowState === null) return;

  if (cfg.enabled !== windowState) {
    cfg.enabled = windowState;
    cfg = saveConfig(cfg);
    for (const guild of client.guilds.cache.values()) {
      cfg = await syncSlotsBoard(guild, cfg, null);
    }
    console.log(
      `[Schedule] Registrations automatically ${
        windowState ? "OPENED" : "CLOSED"
      } at ${getCurrentHHMMInTimeZone(cfg.timezone)} (${cfg.timezone})`
    );
  }
}

// Parses strict %register format:
// %register
// Team Name
// Team Tag
// @manager
function parseRegisterMessage(content) {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 4) return null;
  if (lines[0].toLowerCase() !== "%register") return null;

  const teamName = lines[1];
  const teamTag = lines[2].replace(/^\[|\]$/g, "").trim();
  const managerLine = lines.slice(3).join(" ").trim();

  const mentionMatch = /^<@!?(\d{17,20})>$/.exec(managerLine);
  const rawIdMatch = /^(\d{17,20})$/.exec(managerLine);
  const managerId = mentionMatch
    ? mentionMatch[1]
    : rawIdMatch
    ? rawIdMatch[1]
    : null;

  if (!teamName || !teamTag || !managerId) return null;

  return {
    teamName,
    teamTag,
    managerId,
  };
}

client.once("ready", () => {
  loadConfig();
  runScheduledCheck().catch(() => {});
  expireUnconfirmedSlots().catch(() => {});
  setInterval(() => {
    runScheduledCheck().catch(() => {});
    expireUnconfirmedSlots().catch(() => {});
  }, 30 * 1000);
  console.log(`Bot is online as ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild) return;

  const trimmedStart = message.content.trimStart();

  // Strict %register registration format
  if (trimmedStart.toLowerCase().startsWith("%register")) {
    const parsed = parseRegisterMessage(trimmedStart);
    if (!parsed) {
      return message.reply(
        "❌ Invalid registration format! Your team is not accepted without this exact format:\n" +
          "```\n" +
          "%register\n" +
          "Team Name\n" +
          "Team Tag\n" +
          "@manager\n" +
          "```"
      );
    }

    let cfg = loadConfig();
    const slotsFull = cfg.acceptedCount >= cfg.maxSlots;

    if (!cfg.enabled || (slotsFull && !cfg.waitlistEnabled)) {
      return message.reply("❌ Registrations are currently closed or full.");
    }

    const managerMember = await message.guild.members
      .fetch(parsed.managerId)
      .catch(() => null);

    if (!managerMember) {
      return message.reply("❌ Mentioned manager was not found in this server.");
    }

    const targetChannel =
      (cfg.staffChannelId &&
        message.guild.channels.cache.get(cfg.staffChannelId)) ||
      message.channel;

    const encodedTag = encodeURIComponent(parsed.teamTag);
    const encodedTeam = encodeURIComponent(parsed.teamName);

    const appEmbed = new EmbedBuilder()
      .setTitle(
        slotsFull
          ? `📋 New Waitlist Registration — ${cfg.title}`
          : `📋 New Registration — ${cfg.title}`
      )
      .addFields(
        { name: "Team Name", value: `**${parsed.teamName}**`, inline: true },
        { name: "Team Tag", value: `**[${parsed.teamTag}]**`, inline: true },
        {
          name: "Manager",
          value: `<@${parsed.managerId}> (\`${parsed.managerId}\`)`,
          inline: false,
        }
      )
      .setColor(slotsFull ? 0x3b82f6 : 0xf59e0b)
      .setTimestamp();

    const decisionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(
          `scrim_accept_${parsed.managerId}_${encodedTag}_${encodedTeam}`
        )
        .setLabel(slotsFull ? "Accept to Waitlist" : "Accept & Assign Role")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`scrim_deny_${parsed.managerId}`)
        .setLabel("Deny")
        .setStyle(ButtonStyle.Danger)
    );

    await targetChannel.send({
      embeds: [appEmbed],
      components: [decisionRow],
    });

    return message.reply(
      `✅ Registration received for **[${parsed.teamTag}] ${parsed.teamName}** (Manager: <@${parsed.managerId}>). Waiting for staff approval.`
    );
  }

  if (!message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  if (command === "ping") {
    return message.reply(`Pong! Latency is **${client.ws.ping}ms**.`);
  }

  if (command === "say") {
    const text = args.join(" ");
    if (!text) {
      return message.reply("Provide text after the command, e.g. `!say Hello!`");
    }
    await message.delete().catch(() => {});
    return message.channel.send({ content: text });
  }

  if (command === "clear") {
    if (
      !message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)
    ) {
      return message.reply(
        "You need `Manage Messages` permission to delete messages."
      );
    }

    const amount = parseInt(args[0], 10);
    if (isNaN(amount) || amount < 1 || amount > 100) {
      return message.reply(
        "Enter a number between **1** and **100**, e.g. `!clear 10`."
      );
    }

    const deleted = await message.channel.bulkDelete(amount, true);
    const reply = await message.channel.send(
      `Deleted **${deleted.size}** messages.`
    );
    setTimeout(() => reply.delete().catch(() => {}), 4000);
  }

  if (command === "kick") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      return message.reply(
        "You need `Kick Members` permission for this command."
      );
    }

    const target = message.mentions.members.first();
    if (!target) {
      return message.reply("Mention a member, e.g. `!kick @user spam`.");
    }
    if (!target.kickable) {
      return message.reply("I cannot kick this member (check role hierarchy).");
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    await target.kick(reason);

    return message.channel.send(
      `👢 **${target.user.tag}** was kicked by **${message.author.tag}** | Reason: ${reason}`
    );
  }

  if (command === "ban") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      return message.reply(
        "You need `Ban Members` permission for this command."
      );
    }

    const target = message.mentions.members.first();
    if (!target) {
      return message.reply("Mention a member, e.g. `!ban @user rules`.");
    }
    if (!target.bannable) {
      return message.reply("I cannot ban this member (check role hierarchy).");
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    await target.ban({ reason });

    return message.channel.send(
      `🔨 **${target.user.tag}** was banned by **${message.author.tag}** | Reason: ${reason}`
    );
  }

  if (command === "ticket-panel") {
    if (
      !message.member.permissions.has(PermissionsBitField.Flags.ManageChannels)
    ) {
      return message.reply(
        "You need `Manage Channels` permission to post the ticket panel."
      );
    }

    const embed = new EmbedBuilder()
      .setTitle("Support / Tickets")
      .setDescription("Click the button below to open a private ticket with staff.")
      .setColor(0x5865f2);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("open_ticket")
        .setLabel("Open Ticket")
        .setStyle(ButtonStyle.Primary)
    );

    return message.channel.send({ embeds: [embed], components: [row] });
  }

  if (command === "scrim-setup") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to configure scrims."
      );
    }

    const cfg = loadConfig();
    return message.channel.send({
      embeds: [buildConfigEmbed(cfg)],
      components: buildConfigRows(cfg),
    });
  }

  if (command === "scrim-slots") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to publish the slots list."
      );
    }

    let cfg = loadConfig();
    cfg.slotsMessageId = "";
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    await message.delete().catch(() => {});
  }

  if (command === "confirm-slots") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to start slot confirmation."
      );
    }

    const minsArg = args[0] ? parseInt(args[0], 10) : 15;
    await startConfirmationPhase(message.guild, message.channel, minsArg);
    await message.delete().catch(() => {});
  }

  if (command === "remove-role") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to remove scrim roles."
      );
    }

    const cfg = loadConfig();
    const mentioned = message.mentions.users.first();
    const targetId = mentioned ? mentioned.id : (args[0] || "").trim();

    if (!targetId || !/^\d{17,20}$/.test(targetId)) {
      return message.reply(
        "Provide a valid user mention or ID, e.g. `!remove-role 123456789012345678`."
      );
    }

    if (!cfg.roleId) {
      return message.reply(
        "No Accepted Role ID is configured in `!scrim-setup`."
      );
    }

    await removeScrimRoleById(message.guild, targetId, cfg.roleId);
    return message.reply(
      `✅ Removed role <@&${cfg.roleId}> from <@${targetId}> (\`${targetId}\`).`
    );
  }
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.guild) return;

  if (interaction.isButton()) {
    if (interaction.customId === "open_ticket") {
      const channelName = `ticket-${interaction.user.username
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")}`;
      const existing = interaction.guild.channels.cache.find(
        (c) => c.name === channelName
      );

      if (existing) {
        return interaction.reply({
          content: `You already have an open ticket: ${existing}`,
          ephemeral: true,
        });
      }

      const ticketChannel = await interaction.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        permissionOverwrites: [
          {
            id: interaction.guild.roles.everyone.id,
            deny: [PermissionsBitField.Flags.ViewChannel],
          },
          {
            id: interaction.user.id,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ReadMessageHistory,
            ],
          },
          {
            id: client.user.id,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ManageChannels,
            ],
          },
        ],
      });

      const closeRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("close_ticket")
          .setLabel("Close Ticket")
          .setStyle(ButtonStyle.Danger)
      );

      await ticketChannel.send({
        content: `Hello ${interaction.user}, staff will assist you shortly.`,
        components: [closeRow],
      });

      return interaction.reply({
        content: `Ticket created: ${ticketChannel}`,
        ephemeral: true,
      });
    }

    if (interaction.customId === "close_ticket") {
      await interaction.reply("Closing ticket...");
      setTimeout(() => {
        interaction.channel.delete().catch(() => {});
      }, 1500);
      return;
    }

    if (interaction.customId === "scrim_cfg_modal") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      const cfg = loadConfig();

      const modal = new ModalBuilder()
        .setCustomId("modal_scrim_config")
        .setTitle("Configure Scrim & Slots");

      const titleInput = new TextInputBuilder()
        .setCustomId("cfg_title")
        .setLabel("Scrim Title")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.title || "Scrims")
        .setRequired(true);

      const slotsInput = new TextInputBuilder()
        .setCustomId("cfg_slots")
        .setLabel("Max Slots (1-100, e.g. 24)")
        .setStyle(TextInputStyle.Short)
        .setValue(String(cfg.maxSlots || 24))
        .setRequired(true);

      const roleInput = new TextInputBuilder()
        .setCustomId("cfg_role_id")
        .setLabel("Accepted Role ID")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.roleId || "")
        .setPlaceholder("Paste Role ID (e.g. 123456789012345678)")
        .setRequired(true);

      const staffChannelInput = new TextInputBuilder()
        .setCustomId("cfg_staff_channel")
        .setLabel("Staff Applications Channel ID (optional)")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.staffChannelId || "")
        .setPlaceholder("Leave empty for current channel")
        .setRequired(false);

      const slotsChannelInput = new TextInputBuilder()
        .setCustomId("cfg_slots_channel")
        .setLabel("Slots List Channel ID (optional)")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.slotsChannelId || "")
        .setPlaceholder("Leave empty for current channel")
        .setRequired(false);

      modal.addComponents(
        new ActionRowBuilder().addComponents(titleInput),
        new ActionRowBuilder().addComponents(slotsInput),
        new ActionRowBuilder().addComponents(roleInput),
        new ActionRowBuilder().addComponents(staffChannelInput),
        new ActionRowBuilder().addComponents(slotsChannelInput)
      );

      return interaction.showModal(modal);
    }

    if (interaction.customId === "scrim_schedule_modal") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      const cfg = loadConfig();

      const modal = new ModalBuilder()
        .setCustomId("modal_scrim_schedule")
        .setTitle("Schedule Registrations (HH:MM)");

      const openInput = new TextInputBuilder()
        .setCustomId("sched_open")
        .setLabel("Open Time (HH:MM, e.g. 18:00, empty=none)")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.openTime || "")
        .setPlaceholder("18:00")
        .setRequired(false);

      const closeInput = new TextInputBuilder()
        .setCustomId("sched_close")
        .setLabel("Close Time (HH:MM, e.g. 20:00, empty=none)")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.closeTime || "")
        .setPlaceholder("20:00")
        .setRequired(false);

      const tzInput = new TextInputBuilder()
        .setCustomId("sched_tz")
        .setLabel("Timezone (e.g. Europe/Berlin, UTC)")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.timezone || "Europe/Berlin")
        .setPlaceholder("Europe/Berlin")
        .setRequired(true);

      modal.addComponents(
        new ActionRowBuilder().addComponents(openInput),
        new ActionRowBuilder().addComponents(closeInput),
        new ActionRowBuilder().addComponents(tzInput)
      );

      return interaction.showModal(modal);
    }

    if (interaction.customId === "scrim_start_confirm") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      const cfg = await startConfirmationPhase(
        interaction.guild,
        interaction.channel,
        15
      );
      await interaction.update({
        embeds: [buildConfigEmbed(cfg)],
        components: buildConfigRows(cfg),
      });
      return;
    }

    if (interaction.customId === "slot_confirm_yes") {
      let cfg = loadConfig();
      const slot = cfg.slots.find((s) => s.userId === interaction.user.id);

      if (!slot) {
        return interaction.reply({
          content: "❌ You do not have an active claimed slot in the list.",
          ephemeral: true,
        });
      }

      slot.confirmed = true;
      cfg = saveConfig(cfg);
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      return interaction.reply({
        content: `✅ Slot **${getSlotEmoji(slot.slot)} (#${slot.slot})** confirmed! Your team letters have been updated.`,
        ephemeral: true,
      });
    }

    if (interaction.customId === "slot_confirm_cancel") {
      let cfg = loadConfig();
      const slot = cfg.slots.find((s) => s.userId === interaction.user.id);

      if (!slot) {
        return interaction.reply({
          content: "❌ You do not have an active claimed slot in the list.",
          ephemeral: true,
        });
      }

      const freedNum = slot.slot;
      if (cfg.roleId) {
        await removeScrimRoleById(
          interaction.guild,
          interaction.user.id,
          cfg.roleId
        );
      }

      slot.team = "";
      slot.tag = "";
      slot.userId = "";
      slot.confirmed = false;
      cfg = saveConfig(cfg);
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      return interaction.reply({
        content: `❌ You cancelled slot **${getSlotEmoji(freedNum)} (#${freedNum})** and your scrim role has been removed.`,
        ephemeral: true,
      });
    }

    if (interaction.customId === "scrim_toggle") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      const cfg = loadConfig();
      cfg.enabled = !cfg.enabled;
      const saved = saveConfig(cfg);

      await interaction.update({
        embeds: [buildConfigEmbed(saved)],
        components: buildConfigRows(saved),
      });
      return;
    }

    if (interaction.customId === "scrim_waitlist_toggle") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      let cfg = loadConfig();
      cfg.waitlistEnabled = !cfg.waitlistEnabled;
      cfg = saveConfig(cfg);
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      await interaction.update({
        embeds: [buildConfigEmbed(cfg)],
        components: buildConfigRows(cfg),
      });
      return;
    }

    if (interaction.customId === "scrim_reset_slots") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      let cfg = loadConfig();
      cfg.slots = buildEmptySlots(cfg.maxSlots);
      cfg.waitlist = [];
      cfg.acceptedCount = 0;
      cfg.confirmActive = false;
      cfg.confirmDeadline = 0;
      cfg = saveConfig(cfg);

      await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      await interaction.update({
        embeds: [buildConfigEmbed(cfg)],
        components: buildConfigRows(cfg),
      });
      return;
    }

    if (interaction.customId === "scrim_post_slots_board") {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content: "You do not have permission for this action.",
          ephemeral: true,
        });
      }

      let cfg = loadConfig();
      cfg.slotsMessageId = "";
      cfg = saveConfig(cfg);
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      return interaction.reply({
        content: "✅ Slots & waitlist list published/updated.",
        ephemeral: true,
      });
    }

    if (
      interaction.customId.startsWith("scrim_accept_") ||
      interaction.customId.startsWith("scrim_deny_")
    ) {
      if (
        !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)
      ) {
        return interaction.reply({
          content:
            "Only staff with `Manage Server` permission can accept or deny registrations.",
          ephemeral: true,
        });
      }

      const isAccept = interaction.customId.startsWith("scrim_accept_");
      const parts = interaction.customId.split("_");
      const applicantId = parts[2];
      const encodedTag = parts[3] || "";
      const encodedTeam = parts[4] || "";

      let cfg = loadConfig();
      const member = await interaction.guild.members
        .fetch(applicantId)
        .catch(() => null);

      if (!isAccept) {
        const deniedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
          .setColor(0xef4444)
          .addFields({
            name: "Decision",
            value: `❌ Denied by ${interaction.user}`,
          });

        return interaction.update({ embeds: [deniedEmbed], components: [] });
      }

      const teamTag = decodeURIComponent(encodedTag || "").trim();
      const teamName =
        decodeURIComponent(encodedTeam || "").trim() ||
        (member ? member.user.username : applicantId);

      const freeSlot = cfg.slots.find((s) => !s.team && !s.userId);

      if (!freeSlot || cfg.acceptedCount >= cfg.maxSlots) {
        if (!cfg.waitlistEnabled) {
          return interaction.reply({
            content: `All slots are full (${cfg.acceptedCount}/${cfg.maxSlots}) and waitlist is disabled.`,
            ephemeral: true,
          });
        }

        cfg.waitlist.push({ team: teamName, tag: teamTag, userId: applicantId });
        cfg = saveConfig(cfg);
        cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

        const wlPos = cfg.waitlist.length;
        const wlEmbed = EmbedBuilder.from(interaction.message.embeds[0])
          .setColor(0x3b82f6)
          .addFields({
            name: "Decision",
            value: `📋 Added to **Waitlist #${wlPos}** by ${interaction.user}`,
          });

        await interaction.update({ embeds: [wlEmbed], components: [] });

        if (member) {
          await member
            .send(
              `📋 Main slots for **${cfg.title}** are full, so **[${teamTag}] ${teamName}** was added to **Waitlist #${wlPos}**.`
            )
            .catch(() => {});
        }
        return;
      }

      let roleStatus = "No role configured.";
      if (cfg.roleId) {
        const role = interaction.guild.roles.cache.get(cfg.roleId);
        if (!role) {
          return interaction.reply({
            content: `Role with ID \`${cfg.roleId}\` was not found in this server. Check \`!scrim-setup\`.`,
            ephemeral: true,
          });
        }

        if (!member) {
          return interaction.reply({
            content: "Manager/applicant was not found in this server.",
            ephemeral: true,
          });
        }

        try {
          await member.roles.add(role);
          roleStatus = `Assigned role ${role}`;
        } catch (err) {
          return interaction.reply({
            content:
              "Could not assign role. Make sure the bot's role in **Server Settings -> Roles** is **above** the target role.",
            ephemeral: true,
          });
        }
      }

      freeSlot.team = teamName;
      freeSlot.tag = teamTag;
      freeSlot.userId = applicantId;
      freeSlot.confirmed = false;
      cfg = saveConfig(cfg);
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      const slotEmoji = getSlotEmoji(freeSlot.slot);
      const acceptedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
        .setColor(0x10b981)
        .addFields({
          name: "Decision",
          value: `✅ Accepted by ${interaction.user} — Slot **${slotEmoji} (#${freeSlot.slot})** (${roleStatus}) — **${cfg.acceptedCount}/${cfg.maxSlots}**`,
        });

      await interaction.update({ embeds: [acceptedEmbed], components: [] });

      if (member) {
        await member
          .send(
            `🎉 Your team **[${teamTag}] ${teamName}** was accepted for **${cfg.title}** in slot **${slotEmoji} (#${freeSlot.slot})**! ${roleStatus}`
          )
          .catch(() => {});
      }
      return;
    }
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId === "modal_scrim_config") {
      const title = interaction.fields.getTextInputValue("cfg_title").trim();
      const slotsRaw = parseInt(
        interaction.fields.getTextInputValue("cfg_slots").trim(),
        10
      );
      const roleId = interaction.fields.getTextInputValue("cfg_role_id").trim();
      const staffChannelId = interaction.fields
        .getTextInputValue("cfg_staff_channel")
        .trim();
      const slotsChannelId = interaction.fields
        .getTextInputValue("cfg_slots_channel")
        .trim();

      if (isNaN(slotsRaw) || slotsRaw < 1 || slotsRaw > 100) {
        return interaction.reply({
          content: "Max slots must be between **1** and **100**.",
          ephemeral: true,
        });
      }

      let cfg = loadConfig();
      const oldMax = cfg.maxSlots;
      cfg.title = title || "Scrims";
      cfg.maxSlots = slotsRaw;
      cfg.roleId = roleId;
      cfg.staffChannelId = staffChannelId;
      cfg.slotsChannelId = slotsChannelId;

      if (slotsRaw > oldMax) {
        for (let i = oldMax + 1; i <= slotsRaw; i++) {
          cfg.slots.push({
            slot: i,
            team: "",
            tag: "",
            userId: "",
            confirmed: false,
          });
        }
      } else if (slotsRaw < oldMax) {
        cfg.slots = cfg.slots.slice(0, slotsRaw);
      }

      cfg = saveConfig(cfg);
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      if (interaction.message) {
        await interaction.message
          .edit({
            embeds: [buildConfigEmbed(cfg)],
            components: buildConfigRows(cfg),
          })
          .catch(() => {});
      }

      return interaction.reply({
        content: "✅ Scrim configuration and plain-text slots list saved!",
        ephemeral: true,
      });
    }

    if (interaction.customId === "modal_scrim_schedule") {
      const openVal = interaction.fields.getTextInputValue("sched_open").trim();
      const closeVal = interaction.fields.getTextInputValue("sched_close").trim();
      const tzVal = interaction.fields.getTextInputValue("sched_tz").trim();

      if (openVal && !isValidTimeHHMM(openVal)) {
        return interaction.reply({
          content:
            "Invalid Open Time format. Use **HH:MM** (e.g. `18:00`) or leave empty.",
          ephemeral: true,
        });
      }

      if (closeVal && !isValidTimeHHMM(closeVal)) {
        return interaction.reply({
          content:
            "Invalid Close Time format. Use **HH:MM** (e.g. `20:00`) or leave empty.",
          ephemeral: true,
        });
      }

      if (!isValidTimeZone(tzVal)) {
        return interaction.reply({
          content:
            "Invalid Timezone. Use a valid IANA timezone like `Europe/Berlin` or `UTC`.",
          ephemeral: true,
        });
      }

      let cfg = loadConfig();
      cfg.openTime = openVal;
      cfg.closeTime = closeVal;
      cfg.timezone = tzVal;
      cfg = saveConfig(cfg);

      await runScheduledCheck();
      cfg = loadConfig();
      cfg = await syncSlotsBoard(interaction.guild, cfg, interaction.channel);

      if (interaction.message) {
        await interaction.message
          .edit({
            embeds: [buildConfigEmbed(cfg)],
            components: buildConfigRows(cfg),
          })
          .catch(() => {});
      }

      return interaction.reply({
        content: `✅ Schedule updated: **${formatScheduleLabel(cfg)}**.`,
        ephemeral: true,
      });
    }
  }
});

http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ETR-Bot is active!");
  })
  .listen(process.env.PORT || 3000, () => {
    console.log(
      `HTTP server listening on port ${process.env.PORT || 3000}`
    );
  });

client.login(process.env.DISCORD_TOKEN);
