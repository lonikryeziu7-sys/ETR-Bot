require("dotenv").config();
const fs = require("fs");
const path = require("path");
const http = require("http");
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField,
} = require("discord.js");

let Tesseract = null;
try {
  Tesseract = require("tesseract.js");
} catch {
  Tesseract = null;
}

let CanvasLib = null;
try {
  CanvasLib = require("@napi-rs/canvas");
} catch {
  CanvasLib = null;
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions,
  ],
});

const PREFIX = "!";
const CONFIG_PATH = path.join(__dirname, "scrim-config.json");
const TEMPLATE_PATH = path.join(__dirname, "template.png");

const CIRCLED_NUMBERS = [
  "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩",
  "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
  "㉑", "㉒", "㉓", "㉔",
];

const BOLD_SANS_MAP = {
  A: "𝗔", B: "𝗕", C: "𝗖", D: "𝗗", E: "𝗘", F: "𝗙", G: "𝗚", H: "𝗛", I: "𝗜",
  J: "𝗝", K: "𝗞", L: "𝗟", M: "𝗠", N: "𝗡", O: "𝗢", P: "𝗣", Q: "𝗤", R: "𝗥",
  S: "𝗦", T: "𝗧", U: "𝗨", V: "𝗩", W: "𝗪", X: "𝗫", Y: "𝗬", Z: "𝗭",
  a: "𝗮", b: "𝗯", c: "𝗰", d: "𝗱", e: "𝗲", f: "𝗳", g: "𝗴", h: "𝗵", i: "𝗶",
  j: "𝗷", k: "𝗸", l: "𝗹", m: "𝗺", n: "𝗻", o: "𝗼", p: "𝗽", q: "𝗾", r: "𝗿",
  s: "𝘀", t: "𝘁", u: "𝘂", v: "𝘃", w: "𝘄", x: "𝘅", y: "𝘆", z: "𝘇",
  0: "𝟬", 1: "𝟭", 2: "𝟮", 3: "𝟯", 4: "𝟰", 5: "𝟱", 6: "𝟲", 7: "𝟳", 8: "𝟴", 9: "𝟵",
};

const NUM_REACTIONS = [
  "0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟",
];
const BACK_EMOJI = "◀️";
const REFRESH_EMOJI = "🔄";

const pendingInputSessions = new Map();
const menuViewByMessage = new Map();

function toConfirmedStyle(text) {
  if (!text) return "";
  const transformed = Array.from(text)
    .map((ch) => BOLD_SANS_MAP[ch] || ch)
    .join("");
  return `**${transformed}** ✅`;
}

function getSlotEmoji(num, cfg = null, isVipSlot = false) {
  if (isVipSlot && cfg && !cfg.disableVipEmoji) {
    return "👑";
  }
  if (num >= 1 && num <= CIRCLED_NUMBERS.length) {
    return CIRCLED_NUMBERS[num - 1];
  }
  return `**${num}.**`;
}

function buildEmptySlots(maxSlots, startSlot = 1, vipSize = 0) {
  const slots = [];
  for (let i = 0; i < maxSlots; i++) {
    const slotNum = startSlot + i;
    slots.push({
      slot: slotNum,
      isVip: i < vipSize,
      team: "",
      tag: "",
      userId: "",
      confirmed: false,
      wwcd: 0,
      place: 0,
      kills: 0,
      total: 0,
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

function extractId(input) {
  if (!input) return "";
  const match = /(\d{17,20})/.exec(String(input).trim());
  return match ? match[1] : "";
}

function normalizeConfig(raw) {
  const safeRaw = raw && typeof raw === "object" ? raw : {};
  const maxSlots =
    Number.isInteger(safeRaw.maxSlots) &&
    safeRaw.maxSlots >= 1 &&
    safeRaw.maxSlots <= 100
      ? safeRaw.maxSlots
      : 24;

  const startSlot =
    Number.isInteger(safeRaw.startSlot) && safeRaw.startSlot >= 1
      ? safeRaw.startSlot
      : 1;

  const vipSize =
    Number.isInteger(safeRaw.vipSize) &&
    safeRaw.vipSize >= 0 &&
    safeRaw.vipSize <= maxSlots
      ? safeRaw.vipSize
      : 0;

  let slots = Array.isArray(safeRaw.slots)
    ? safeRaw.slots.slice(0, maxSlots)
    : [];
  if (slots.length < maxSlots) {
    for (let i = slots.length; i < maxSlots; i++) {
      slots.push({
        slot: startSlot + i,
        isVip: i < vipSize,
        team: "",
        tag: "",
        userId: "",
        confirmed: false,
        wwcd: 0,
        place: 0,
        kills: 0,
        total: 0,
      });
    }
  }
  slots = slots.map((s, idx) => ({
    slot: startSlot + idx,
    isVip: typeof s?.isVip === "boolean" ? s.isVip : idx < vipSize,
    team: typeof s?.team === "string" ? s.team : "",
    tag: typeof s?.tag === "string" ? s.tag : "",
    userId: typeof s?.userId === "string" ? s.userId : "",
    confirmed: Boolean(s?.confirmed),
    wwcd: Number.isFinite(Number(s?.wwcd)) ? Number(s.wwcd) : 0,
    place: Number.isFinite(Number(s?.place)) ? Number(s.place) : 0,
    kills: Number.isFinite(Number(s?.kills)) ? Number(s.kills) : 0,
    total: Number.isFinite(Number(s?.total)) ? Number(s.total) : 0,
  }));

  const waitlist = Array.isArray(safeRaw.waitlist)
    ? safeRaw.waitlist
        .filter((w) => w && (w.team || w.userId))
        .map((w) => ({
          team: typeof w.team === "string" ? w.team : "",
          tag: typeof w.tag === "string" ? w.tag : "",
          userId: typeof w.userId === "string" ? w.userId : "",
        }))
    : [];

  const logos =
    safeRaw.logos &&
    typeof safeRaw.logos === "object" &&
    !Array.isArray(safeRaw.logos)
      ? safeRaw.logos
      : {};

  const acceptedCount = slots.filter((s) => Boolean(s.team || s.userId)).length;

  return {
    scrimId:
      typeof safeRaw.scrimId === "string" && safeRaw.scrimId.trim()
        ? safeRaw.scrimId.trim().toUpperCase()
        : "ETRSCRIM",
    title:
      typeof safeRaw.title === "string" && safeRaw.title.trim()
        ? safeRaw.title.trim()
        : "ETR SCRIM",
    enabled: typeof safeRaw.enabled === "boolean" ? safeRaw.enabled : true,
    waitlistEnabled:
      typeof safeRaw.waitlistEnabled === "boolean"
        ? safeRaw.waitlistEnabled
        : true,
    automateSlots: Boolean(safeRaw.automateSlots),
    disableEmbed:
      typeof safeRaw.disableEmbed === "boolean" ? safeRaw.disableEmbed : true,
    disableVipEmoji:
      typeof safeRaw.disableVipEmoji === "boolean"
        ? safeRaw.disableVipEmoji
        : false,
    vipSize,
    startSlot,
    maxSlots,
    acceptedCount,
    openTime:
      typeof safeRaw.openTime === "string" && isValidTimeHHMM(safeRaw.openTime)
        ? safeRaw.openTime.trim()
        : "",
    closeTime:
      typeof safeRaw.closeTime === "string" && isValidTimeHHMM(safeRaw.closeTime)
        ? safeRaw.closeTime.trim()
        : "",
    timezone:
      typeof safeRaw.timezone === "string" && isValidTimeZone(safeRaw.timezone)
        ? safeRaw.timezone.trim()
        : "CET",
    roleId: typeof safeRaw.roleId === "string" ? safeRaw.roleId.trim() : "",
    staffChannelId:
      typeof safeRaw.staffChannelId === "string"
        ? safeRaw.staffChannelId.trim()
        : "",
    slotsChannelId:
      typeof safeRaw.slotsChannelId === "string"
        ? safeRaw.slotsChannelId.trim()
        : "",
    logoChannelId:
      typeof safeRaw.logoChannelId === "string"
        ? safeRaw.logoChannelId.trim()
        : "",
    resultsChannelId:
      typeof safeRaw.resultsChannelId === "string"
        ? safeRaw.resultsChannelId.trim()
        : "",
    sheetUrl: typeof safeRaw.sheetUrl === "string" ? safeRaw.sheetUrl.trim() : "",
    resultFontColor:
      typeof safeRaw.resultFontColor === "string" &&
      safeRaw.resultFontColor.trim()
        ? safeRaw.resultFontColor.trim()
        : "#141414",
    slotsMessageId:
      typeof safeRaw.slotsMessageId === "string"
        ? safeRaw.slotsMessageId.trim()
        : "",
    openMsg: typeof safeRaw.openMsg === "string" ? safeRaw.openMsg : "",
    closeMsg: typeof safeRaw.closeMsg === "string" ? safeRaw.closeMsg : "",
    confirmOpenMsg:
      typeof safeRaw.confirmOpenMsg === "string" ? safeRaw.confirmOpenMsg : "",
    confirmCloseMsg:
      typeof safeRaw.confirmCloseMsg === "string"
        ? safeRaw.confirmCloseMsg
        : "",
    confirmActive: Boolean(safeRaw.confirmActive),
    confirmDeadline:
      typeof safeRaw.confirmDeadline === "number" ? safeRaw.confirmDeadline : 0,
    confirmMinutes:
      typeof safeRaw.confirmMinutes === "number" && safeRaw.confirmMinutes > 0
        ? safeRaw.confirmMinutes
        : 15,
    slots,
    waitlist,
    logos,
  };
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    const def = normalizeConfig({});
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(def, null, 2));
    return def;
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

function renderCustomTemplate(template, cfg, extra = {}) {
  if (!template || !template.trim()) return "";
  return template
    .replace(/\{title\}/gi, cfg.title)
    .replace(/\{slots\}/gi, `${cfg.acceptedCount}/${cfg.maxSlots}`)
    .replace(/\{maxSlots\}/gi, String(cfg.maxSlots))
    .replace(/\{role\}/gi, cfg.roleId ? `<@&${cfg.roleId}>` : "")
    .replace(
      /\{minutes\}/gi,
      extra.minutes ? String(extra.minutes) : String(cfg.confirmMinutes)
    )
    .replace(
      /\{deadline\}/gi,
      extra.deadlineUnix ? `<t:${extra.deadlineUnix}:R>` : ""
    );
}

async function resolveChannel(guild, channelId, fallbackChannel = null) {
  if (channelId) {
    const ch =
      guild.channels.cache.get(channelId) ||
      (await guild.channels.fetch(channelId).catch(() => null));
    if (ch) return ch;
  }
  return fallbackChannel;
}

async function assignScrimRoleById(guild, userId, roleId) {
  if (!guild || !userId || !roleId) return false;
  const role = guild.roles.cache.get(roleId);
  if (!role) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;
  await member.roles.add(role).catch(() => {});
  return true;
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
  const vipTag = s.isVip ? " [VIP]" : "";
  const userPart = s.userId ? `<@${s.userId}>` : "";
  return `${displayTeam}${vipTag} ${userPart}`.trim();
}

function buildSlotsPlainMessage(cfg) {
  const lines = [`__**${cfg.title} ${cfg.maxSlots} SLOT**__`, ""];

  for (const s of cfg.slots) {
    const emoji = getSlotEmoji(s.slot, cfg, s.isVip);
    if (s.team || s.userId) {
      lines.push(`${emoji} ${formatSlotEntryText(s)}`);
    } else if (s.isVip) {
      lines.push(`${emoji} - [VIP]`);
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
  const targetChannel = await resolveChannel(
    guild,
    cfg.slotsChannelId,
    fallbackChannel
  );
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

function promoteWaitlistIfNeeded(cfg) {
  if (!cfg.automateSlots && !cfg.waitlistEnabled) return cfg;
  while (cfg.waitlist.length > 0) {
    const freeRegularSlot = cfg.slots.find(
      (s) => !s.isVip && !s.team && !s.userId
    );
    if (!freeRegularSlot) break;
    const nextTeam = cfg.waitlist.shift();
    freeRegularSlot.team = nextTeam.team;
    freeRegularSlot.tag = nextTeam.tag;
    freeRegularSlot.userId = nextTeam.userId;
    freeRegularSlot.confirmed = false;
  }
  return cfg;
}

async function assignTeamToSlot(guild, cfg, { teamName, teamTag, userId, targetSlotNum = null, forceVip = false }) {
  let chosenSlot = null;

  if (targetSlotNum !== null) {
    chosenSlot = cfg.slots.find((s) => s.slot === targetSlotNum) || null;
    if (!chosenSlot) {
      return { ok: false, reason: `Slot #${targetSlotNum} does not exist.` };
    }
    if (forceVip) {
      chosenSlot.isVip = true;
    }
  } else if (forceVip) {
    chosenSlot = cfg.slots.find((s) => s.isVip && !s.team && !s.userId) || null;
    if (!chosenSlot) {
      return { ok: false, reason: "No free VIP slot available." };
    }
  } else {
    // Public auto-accept: fill non-VIP slots first so VIP slots stay reserved unless manually assigned
    chosenSlot = cfg.slots.find((s) => !s.isVip && !s.team && !s.userId) || null;
  }

  if (chosenSlot) {
    chosenSlot.team = teamName;
    chosenSlot.tag = teamTag;
    chosenSlot.userId = userId;
    chosenSlot.confirmed = false;

    if (cfg.roleId && userId) {
      await assignScrimRoleById(guild, userId, cfg.roleId);
    }

    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(guild, cfg, null);
    return { ok: true, type: "slot", slot: chosenSlot, cfg };
  }

  if (cfg.waitlistEnabled) {
    cfg.waitlist.push({ team: teamName, tag: teamTag, userId });
    if (cfg.roleId && userId) {
      await assignScrimRoleById(guild, userId, cfg.roleId);
    }
    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(guild, cfg, null);
    return { ok: true, type: "waitlist", position: cfg.waitlist.length, cfg };
  }

  return { ok: false, reason: "All slots are full and waitlist is disabled." };
}

function buildReactionConfigEmbed(cfg, view = "main") {
  if (view === "general") {
    return new EmbedBuilder()
      .setTitle(`⚙️ Settings Menu (${cfg.title})`)
      .setDescription(
        "*(React to manage)*\n\n" +
          `1️⃣ **Scrim ID**\n\`${cfg.scrimId}\`\n\n` +
          `2️⃣ **Name of Scrim**\n\`${cfg.title}\`\n\n` +
          `3️⃣ **Lobby Size**\n\`${cfg.maxSlots}\`\n\n` +
          `4️⃣ **VIP Size**\n\`${cfg.vipSize}\`\n\n` +
          `5️⃣ **Start Slot**\n\`${cfg.startSlot}\`\n\n` +
          `6️⃣ **Automate Slots:** \`${cfg.automateSlots ? "YES" : "NO"}\`\n` +
          `> Auto replace canceled teams with waitlisted teams, and auto add new reg teams to free slot (if waitlist channel is open).\n\n` +
          `7️⃣ **Disable Embed:** \`${cfg.disableEmbed ? "YES" : "NO"}\`\n\n` +
          `8️⃣ **Disable VIP Emoji (Slot):** \`${cfg.disableVipEmoji ? "YES" : "NO"}\`\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x0ea5e9);
  }

  if (view === "channels") {
    return new EmbedBuilder()
      .setTitle(`📺 Channels Menu (${cfg.title})`)
      .setDescription(
        "*(React to set channel ID or mention in next message)*\n\n" +
          `1️⃣ **Staff Channel:** ${cfg.staffChannelId ? `<#${cfg.staffChannelId}>` : "Not set"}\n` +
          `2️⃣ **Slots List Channel:** ${cfg.slotsChannelId ? `<#${cfg.slotsChannelId}>` : "Current"}\n` +
          `3️⃣ **Logo Channel:** ${cfg.logoChannelId ? `<#${cfg.logoChannelId}>` : "Not set"}\n` +
          `4️⃣ **Results Channel:** ${cfg.resultsChannelId ? `<#${cfg.resultsChannelId}>` : "Current"}\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x2563eb);
  }

  if (view === "messages") {
    return new EmbedBuilder()
      .setTitle(`💬 Messages Menu (${cfg.title})`)
      .setDescription(
        "*(React to set custom message text in next message)*\n\n" +
          `1️⃣ **Open Registration Msg:** ${cfg.openMsg ? `\`${cfg.openMsg.slice(0, 60)}\`` : "Default"}\n` +
          `2️⃣ **Close Registration Msg:** ${cfg.closeMsg ? `\`${cfg.closeMsg.slice(0, 60)}\`` : "Default"}\n` +
          `3️⃣ **Confirm Open Msg:** ${cfg.confirmOpenMsg ? `\`${cfg.confirmOpenMsg.slice(0, 60)}\`` : "Default"}\n` +
          `4️⃣ **Confirm Close Msg:** ${cfg.confirmCloseMsg ? `\`${cfg.confirmCloseMsg.slice(0, 60)}\`` : "Default"}\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x2563eb);
  }

  if (view === "schedule") {
    return new EmbedBuilder()
      .setTitle(`🕒 Scrim Days & Time (${cfg.timezone})`)
      .setDescription(
        "*(React to update schedule)*\n\n" +
          `1️⃣ **Open Time (HH:MM):** \`${cfg.openTime || "Not set"}\`\n` +
          `2️⃣ **Close Time (HH:MM):** \`${cfg.closeTime || "Not set"}\`\n` +
          `3️⃣ **Timezone:** \`${cfg.timezone}\`\n` +
          `4️⃣ **Clear Schedule (Manual):** React with 4️⃣\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x2563eb);
  }

  return new EmbedBuilder()
    .setTitle(`🛠️ Management Panel (${cfg.title})`)
    .setDescription(
      "*(React with number emoji to configure — %register auto-accepts)*\n\n" +
        `0️⃣ **Status:** \`${cfg.enabled ? "ON" : "OFF"}\`\nTurn on/off scrim registrations\n\n` +
        `1️⃣ **General**\nScrim ID, Name, Lobby Size, VIP Size (\`${cfg.vipSize}\`), Start Slot, Automate Slots\n\n` +
        `2️⃣ **Roles**\nAccepted Role: ${cfg.roleId ? `<@&${cfg.roleId}>` : "Not set"}\n\n` +
        `3️⃣ **Channels**\nStaff, Slots List, Logo, Results channels\n\n` +
        `4️⃣ **Scrim Days & Time (${cfg.timezone})**\nCurrent: \`${formatScheduleLabel(cfg)}\`\n\n` +
        `5️⃣ **Messages**\nCustomize open/close registration & confirmation messages\n\n` +
        `6️⃣ **Waitlist**\nStatus: \`${cfg.waitlistEnabled ? `ON (${cfg.waitlist.length})` : "OFF"}\`\n\n` +
        `7️⃣ **Result**\nResult font color: \`${cfg.resultFontColor}\`\n\n` +
        `8️⃣ **Sheet / Link**\n${cfg.sheetUrl || "Not set"}\n\n` +
        `9️⃣ **Reset Slots**\nClear all claimed slots & waitlist\n\n` +
        `🔟 **Publish / Sync Slots**\nPost or update plain-text slots board`
    )
    .setColor(0x2563eb);
}

function getReactionsForView(view) {
  if (view === "general") {
    return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", BACK_EMOJI, REFRESH_EMOJI];
  }
  if (view === "channels" || view === "messages" || view === "schedule") {
    return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", BACK_EMOJI, REFRESH_EMOJI];
  }
  return NUM_REACTIONS.concat([REFRESH_EMOJI]);
}

async function openReactionConfigPanel(channel, view = "main") {
  const cfg = loadConfig();
  const msg = await channel.send({
    embeds: [buildReactionConfigEmbed(cfg, view)],
  });
  menuViewByMessage.set(msg.id, view);
  for (const emoji of getReactionsForView(view)) {
    await msg.react(emoji).catch(() => {});
  }
  return msg;
}

async function renderReactionConfigMessage(msg, view) {
  const cfg = loadConfig();
  menuViewByMessage.set(msg.id, view);
  await msg.edit({ embeds: [buildReactionConfigEmbed(cfg, view)] }).catch(() => {});
  await msg.reactions.removeAll().catch(() => {});
  for (const emoji of getReactionsForView(view)) {
    await msg.react(emoji).catch(() => {});
  }
}

async function promptTextSetting(channel, userId, configMsg, promptText, onValueSaved) {
  const key = `${channel.guild.id}:${channel.id}:${userId}`;
  const askMsg = await channel.send(
    `✏️ <@${userId}> ${promptText} *(type \`cancel\` to abort)*`
  );
  pendingInputSessions.set(key, {
    configMsg,
    askMsg,
    handler: async (content) => {
      if (content.trim().toLowerCase() === "cancel") {
        await askMsg.delete().catch(() => {});
        return "Cancelled.";
      }
      const replyText = await onValueSaved(content.trim());
      await askMsg.delete().catch(() => {});
      return replyText;
    },
  });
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

  const targetChannel = await resolveChannel(guild, cfg.slotsChannelId, channel);
  const unixDeadline = Math.floor(cfg.confirmDeadline / 1000);

  const customText = renderCustomTemplate(cfg.confirmOpenMsg, cfg, {
    minutes: safeMins,
    deadlineUnix: unixDeadline,
  });

  const body =
    customText ||
    `⏳ **SLOT CONFIRMATION STARTED** (${safeMins} min — deadline <t:${unixDeadline}:R>)\n` +
      `Claimed teams must click **✅ Confirm Slot** to keep their spot and change their team text style.\n` +
      `Teams that click **❌ Cancel & Remove Role** or do not confirm in time will lose their slot and have their role removed.`;

  await targetChannel.send({
    content: body.slice(0, 2000),
    components: [buildConfirmActionRow()],
  });

  return cfg;
}

async function closeConfirmationPhase(guild, channel, removeUnconfirmed = true) {
  let cfg = loadConfig();

  if (removeUnconfirmed) {
    for (const s of cfg.slots) {
      if ((s.team || s.userId) && !s.confirmed) {
        if (s.userId && cfg.roleId) {
          await removeScrimRoleById(guild, s.userId, cfg.roleId);
        }
        s.team = "";
        s.tag = "";
        s.userId = "";
        s.confirmed = false;
      }
    }
  }

  cfg = promoteWaitlistIfNeeded(cfg);
  cfg.confirmActive = false;
  cfg.confirmDeadline = 0;
  cfg = saveConfig(cfg);
  cfg = await syncSlotsBoard(guild, cfg, channel);

  const targetChannel = await resolveChannel(guild, cfg.slotsChannelId, channel);
  const customClose = renderCustomTemplate(cfg.confirmCloseMsg, cfg);
  const closeBody =
    customClose ||
    `🔒 **SLOT CONFIRMATION CLOSED** for **${cfg.title}**. Unconfirmed slots were cleared and their roles removed.`;

  await targetChannel.send({ content: closeBody.slice(0, 2000) });
  return cfg;
}

async function expireUnconfirmedSlots() {
  let cfg = loadConfig();
  if (!cfg.confirmActive || !cfg.confirmDeadline) return;
  if (Date.now() < cfg.confirmDeadline) return;

  for (const guild of client.guilds.cache.values()) {
    cfg = await closeConfirmationPhase(guild, null, true);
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
  }
}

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

  return { teamName, teamTag, managerId };
}

function parseLogoMessage(content) {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines[0].toLowerCase() !== "%logo") return null;

  if (lines.length >= 3) {
    return {
      mode: "set",
      teamName: lines[1].replace(/^\[|\]$/g, "").trim(),
      logo: lines.slice(2).join(" ").trim(),
    };
  }

  if (lines.length === 2) {
    const singleRest = lines[1].trim();
    const parts = singleRest.split(/\s+/);
    if (parts.length >= 2 && /^https?:\/\//i.test(parts[parts.length - 1])) {
      const logo = parts.pop();
      const teamName = parts.join(" ").replace(/^\[|\]$/g, "").trim();
      return { mode: "set", teamName, logo };
    }
    return {
      mode: "get",
      teamName: singleRest.replace(/^\[|\]$/g, "").trim(),
    };
  }

  const afterCmd = lines[0].slice("%logo".length).trim();
  if (!afterCmd) return null;
  return {
    mode: "get",
    teamName: afterCmd.replace(/^\[|\]$/g, "").trim(),
  };
}

function getResultsRowCoords(slotNumber, width, height) {
  const isRightCol = slotNumber > 10;
  const zeroBasedIndex = isRightCol ? slotNumber - 11 : slotNumber - 1;
  const totalRowsInCol = 10;

  const topY = height * 0.255;
  const bottomY = height * 0.785;
  const stepY = (bottomY - topY) / (totalRowsInCol - 1);
  const y = topY + zeroBasedIndex * stepY;

  if (!isRightCol) {
    return {
      teamX: width * 0.085,
      wwcdX: width * 0.305,
      placeX: width * 0.365,
      killsX: width * 0.425,
      totalX: width * 0.485,
      y,
    };
  }

  return {
    teamX: width * 0.575,
    wwcdX: width * 0.795,
    placeX: width * 0.855,
    killsX: width * 0.915,
    totalX: width * 0.968,
    y,
  };
}

async function generateResultsImage(cfg, rowsData) {
  if (!CanvasLib || !fs.existsSync(TEMPLATE_PATH)) {
    return null;
  }

  const { createCanvas, loadImage } = CanvasLib;
  const image = await loadImage(TEMPLATE_PATH);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");

  ctx.drawImage(image, 0, 0, image.width, image.height);

  const dateStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: isValidTimeZone(cfg.timezone) ? cfg.timezone : "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());

  ctx.save();
  ctx.fillStyle = cfg.resultFontColor || "#141414";
  ctx.font = `bold ${Math.round(image.height * 0.026)}px sans-serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(dateStr, image.width * 0.975, image.height * 0.045);
  ctx.restore();

  for (const item of rowsData) {
    if (!item || !item.team || item.slot < 1 || item.slot > 20) continue;
    const coords = getResultsRowCoords(item.slot, image.width, image.height);
    const fontSize = Math.max(14, Math.round(image.height * 0.021));

    ctx.save();
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.textBaseline = "middle";

    ctx.fillStyle = cfg.resultFontColor || "#141414";
    ctx.textAlign = "left";
    const cleanTeam = String(item.team)
      .replace(/^\[[^\]]+\]\s*/, "")
      .toUpperCase();
    ctx.fillText(cleanTeam, coords.teamX, coords.y);

    if (Number(item.wwcd) > 0) {
      ctx.textAlign = "center";
      ctx.fillText("WWCD", coords.wwcdX, coords.y);
    }

    ctx.textAlign = "center";
    if (item.place !== undefined && item.place !== null) {
      ctx.fillText(String(item.place), coords.placeX, coords.y);
    }
    if (item.kills !== undefined && item.kills !== null) {
      ctx.fillText(String(item.kills), coords.killsX, coords.y);
    }
    if (item.total !== undefined && item.total !== null) {
      ctx.fillText(String(item.total), coords.totalX, coords.y);
    }

    ctx.restore();
  }

  return canvas.toBuffer("image/png");
}

function updateScoresFromOcr(cfg, ocrText) {
  const rawLines = ocrText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (const s of cfg.slots) {
    if (!s.team && !s.tag) continue;
    const tagClean = (s.tag || "")
      .replace(/^\[|\]$/g, "")
      .trim()
      .toLowerCase();
    const teamClean = (s.team || "").trim().toLowerCase();

    const matchedLine = rawLines.find(
      (line) =>
        (tagClean &&
          tagClean.length >= 2 &&
          line.toLowerCase().includes(tagClean)) ||
        (teamClean &&
          teamClean.length >= 2 &&
          line.toLowerCase().includes(teamClean))
    );

    if (matchedLine) {
      const nums = (matchedLine.match(/\d+/g) || []).map(Number);
      if (nums.length >= 1) {
        const killsVal = nums.length >= 2 ? nums[nums.length - 2] : 0;
        const ptsVal = nums[nums.length - 1];
        s.kills += killsVal;
        s.total += ptsVal;
      }
    }
  }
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

client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;
  if (reaction.partial) {
    await reaction.fetch().catch(() => {});
  }
  const msg = reaction.message;
  if (!msg || !msg.guild) return;

  const view = menuViewByMessage.get(msg.id);
  if (!view) return;

  const member = await msg.guild.members.fetch(user.id).catch(() => null);
  if (!member || !member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    return;
  }

  await reaction.users.remove(user.id).catch(() => {});

  const emoji = reaction.emoji.name;
  let cfg = loadConfig();

  if (emoji === REFRESH_EMOJI) {
    await renderReactionConfigMessage(msg, view);
    return;
  }

  if (emoji === BACK_EMOJI && view !== "main") {
    await renderReactionConfigMessage(msg, "main");
    return;
  }

  if (view === "main") {
    if (emoji === "0️⃣") {
      cfg.enabled = !cfg.enabled;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "main");
      return;
    }
    if (emoji === "1️⃣") {
      await renderReactionConfigMessage(msg, "general");
      return;
    }
    if (emoji === "2️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "mention `@role` or paste **Role ID**:",
        async (val) => {
          const rid = extractId(val);
          if (!rid) return "❌ Invalid Role ID.";
          cfg = loadConfig();
          cfg.roleId = rid;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "main");
          return `✅ Role set to <@&${rid}>.`;
        }
      );
      return;
    }
    if (emoji === "3️⃣") {
      await renderReactionConfigMessage(msg, "channels");
      return;
    }
    if (emoji === "4️⃣") {
      await renderReactionConfigMessage(msg, "schedule");
      return;
    }
    if (emoji === "5️⃣") {
      await renderReactionConfigMessage(msg, "messages");
      return;
    }
    if (emoji === "6️⃣") {
      cfg.waitlistEnabled = !cfg.waitlistEnabled;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "main");
      return;
    }
    if (emoji === "7️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter **Result Font Color** hex (e.g. `#141414`):",
        async (val) => {
          cfg = loadConfig();
          cfg.resultFontColor = val || "#141414";
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "main");
          return `✅ Result font color set to \`${cfg.resultFontColor}\`.`;
        }
      );
      return;
    }
    if (emoji === "8️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter **Sheet / Link URL** (or `none`):",
        async (val) => {
          cfg = loadConfig();
          cfg.sheetUrl = val.toLowerCase() === "none" ? "" : val;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "main");
          return "✅ Sheet URL updated.";
        }
      );
      return;
    }
    if (emoji === "9️⃣") {
      cfg.slots = buildEmptySlots(cfg.maxSlots, cfg.startSlot, cfg.vipSize);
      cfg.waitlist = [];
      cfg.acceptedCount = 0;
      cfg.confirmActive = false;
      cfg.confirmDeadline = 0;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "main");
      return;
    }
    if (emoji === "🔟") {
      cfg.slotsMessageId = "";
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "main");
      return;
    }
  }

  if (view === "general") {
    if (emoji === "1️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter new **Scrim ID**:",
        async (val) => {
          cfg = loadConfig();
          cfg.scrimId = val.toUpperCase();
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "general");
          return `✅ Scrim ID set to \`${cfg.scrimId}\`.`;
        }
      );
    } else if (emoji === "2️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter new **Name of Scrim**:",
        async (val) => {
          cfg = loadConfig();
          cfg.title = val;
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "general");
          return `✅ Scrim name set to **${cfg.title}**.`;
        }
      );
    } else if (emoji === "3️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter new **Lobby Size** (`1-100`):",
        async (val) => {
          const num = parseInt(val, 10);
          if (isNaN(num) || num < 1 || num > 100) return "❌ Number 1-100.";
          cfg = loadConfig();
          cfg.maxSlots = num;
          cfg.slots = buildEmptySlots(num, cfg.startSlot, cfg.vipSize);
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "general");
          return `✅ Lobby Size set to **${num}**.`;
        }
      );
    } else if (emoji === "4️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter new **VIP Size** (`0+`):",
        async (val) => {
          const num = parseInt(val, 10);
          if (isNaN(num) || num < 0 || num > cfg.maxSlots) {
            return `❌ Number between 0 and ${cfg.maxSlots}.`;
          }
          cfg = loadConfig();
          cfg.vipSize = num;
          cfg.slots = cfg.slots.map((s, idx) => ({ ...s, isVip: idx < num }));
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "general");
          return `✅ VIP Size set to **${num}**.`;
        }
      );
    } else if (emoji === "5️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter new **Start Slot** (`1+`):",
        async (val) => {
          const num = parseInt(val, 10);
          if (isNaN(num) || num < 1) return "❌ Must be >= 1.";
          cfg = loadConfig();
          cfg.startSlot = num;
          cfg.slots = buildEmptySlots(cfg.maxSlots, num, cfg.vipSize);
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "general");
          return `✅ Start Slot set to **${num}**.`;
        }
      );
    } else if (emoji === "6️⃣") {
      cfg.automateSlots = !cfg.automateSlots;
      cfg = saveConfig(cfg);
      await renderReactionConfigMessage(msg, "general");
    } else if (emoji === "7️⃣") {
      cfg.disableEmbed = !cfg.disableEmbed;
      cfg = saveConfig(cfg);
      await renderReactionConfigMessage(msg, "general");
    } else if (emoji === "8️⃣") {
      cfg.disableVipEmoji = !cfg.disableVipEmoji;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "general");
    }
  }

  if (view === "channels") {
    const mapCh = {
      "1️⃣": ["staffChannelId", "Staff Channel"],
      "2️⃣": ["slotsChannelId", "Slots List Channel"],
      "3️⃣": ["logoChannelId", "Logo Channel"],
      "4️⃣": ["resultsChannelId", "Results Channel"],
    };
    if (mapCh[emoji]) {
      const [field, label] = mapCh[emoji];
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        `mention \`#channel\` or paste **Channel ID** for **${label}**:`,
        async (val) => {
          const cid = extractId(val);
          if (!cid) return "❌ Invalid Channel ID.";
          cfg = loadConfig();
          cfg[field] = cid;
          if (field === "slotsChannelId") cfg.slotsMessageId = "";
          cfg = saveConfig(cfg);
          if (field === "slotsChannelId") {
            await syncSlotsBoard(msg.guild, cfg, msg.channel);
          }
          await renderReactionConfigMessage(msg, "channels");
          return `✅ ${label} set to <#${cid}>.`;
        }
      );
    }
  }

  if (view === "messages") {
    const mapMsg = {
      "1️⃣": ["openMsg", "Open Registration Msg"],
      "2️⃣": ["closeMsg", "Close Registration Msg"],
      "3️⃣": ["confirmOpenMsg", "Confirm Open Msg"],
      "4️⃣": ["confirmCloseMsg", "Confirm Close Msg"],
    };
    if (mapMsg[emoji]) {
      const [field, label] = mapMsg[emoji];
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        `enter custom text for **${label}**:`,
        async (val) => {
          cfg = loadConfig();
          cfg[field] = val;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "messages");
          return `✅ Saved **${label}**.`;
        }
      );
    }
  }

  if (view === "schedule") {
    if (emoji === "1️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter **Open Time** (`HH:MM`, e.g. `18:00`):",
        async (val) => {
          if (!isValidTimeHHMM(val)) return "❌ Use HH:MM (e.g. 18:00).";
          cfg = loadConfig();
          cfg.openTime = val;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "schedule");
          return `✅ Open Time set to \`${val}\`.`;
        }
      );
    } else if (emoji === "2️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter **Close Time** (`HH:MM`, e.g. `20:00`):",
        async (val) => {
          if (!isValidTimeHHMM(val)) return "❌ Use HH:MM (e.g. 20:00).";
          cfg = loadConfig();
          cfg.closeTime = val;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "schedule");
          return `✅ Close Time set to \`${val}\`.`;
        }
      );
    } else if (emoji === "3️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter **Timezone** (e.g. `Europe/Berlin`, `CET`, `UTC`):",
        async (val) => {
          if (!isValidTimeZone(val)) return "❌ Invalid Timezone.";
          cfg = loadConfig();
          cfg.timezone = val;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "schedule");
          return `✅ Timezone set to \`${val}\`.`;
        }
      );
    } else if (emoji === "4️⃣") {
      cfg.openTime = "";
      cfg.closeTime = "";
      cfg = saveConfig(cfg);
      await renderReactionConfigMessage(msg, "schedule");
    }
  }
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild) return;

  const sessionKey = `${message.guild.id}:${message.channel.id}:${message.author.id}`;
  if (pendingInputSessions.has(sessionKey)) {
    const session = pendingInputSessions.get(sessionKey);
    pendingInputSessions.delete(sessionKey);
    const resText = await session.handler(message.content);
    await message.delete().catch(() => {});
    const info = await message.channel.send(resText);
    setTimeout(() => info.delete().catch(() => {}), 4000);
    return;
  }

  const trimmedStart = message.content.trimStart();

  if (trimmedStart.toLowerCase().startsWith("%logo")) {
    const parsedLogo = parseLogoMessage(trimmedStart);
    if (!parsedLogo || !parsedLogo.teamName) {
      return message.reply(
        "Use:\n```\n%logo\nTeam Name\n```\nor to save:\n```\n%logo\nTeam Name\nLogo Link / Emoji\n```"
      );
    }

    let cfg = loadConfig();
    const key = parsedLogo.teamName.toLowerCase();

    if (parsedLogo.mode === "set") {
      cfg.logos[key] = parsedLogo.logo;
      cfg = saveConfig(cfg);
      return message.reply(
        `✅ Saved logo for **${parsedLogo.teamName}**: ${parsedLogo.logo}`
      );
    }

    const foundLogo = cfg.logos[key];
    if (!foundLogo) {
      return message.reply(`❌ No logo found for **${parsedLogo.teamName}**.`);
    }
    return message.reply(`🛡️ **${parsedLogo.teamName}** logo:\n${foundLogo}`);
  }

  // Strict %register registration format -> AUTO-ACCEPTED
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
    if (!cfg.enabled) {
      return message.reply("❌ Registrations are currently closed.");
    }

    const managerMember = await message.guild.members
      .fetch(parsed.managerId)
      .catch(() => null);

    if (!managerMember) {
      return message.reply("❌ Mentioned manager was not found in this server.");
    }

    const result = await assignTeamToSlot(message.guild, cfg, {
      teamName: parsed.teamName,
      teamTag: parsed.teamTag,
      userId: parsed.managerId,
      targetSlotNum: null,
      forceVip: false,
    });

    if (!result.ok) {
      return message.reply(`❌ ${result.reason}`);
    }

    if (result.type === "waitlist") {
      return message.reply(
        `📋 Main slots are full — **[${parsed.teamTag}] ${parsed.teamName}** (<@${parsed.managerId}>) was auto-added to **Waitlist #${result.position}**.`
      );
    }

    const slotEmoji = getSlotEmoji(result.slot.slot, result.cfg, result.slot.isVip);
    return message.reply(
      `✅ Auto-accepted **[${parsed.teamTag}] ${parsed.teamName}** (<@${parsed.managerId}>) in slot **${slotEmoji} (#${result.slot.slot})**!`
    );
  }

  if (!message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  if (command === "init" || command === "config") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const subView = args[0]?.toLowerCase() === "general" ? "general" : "main";
    await openReactionConfigPanel(message.channel, subView);
    return;
  }

  // Staff Manage Slots: !set-vip <count>
  if (command === "set-vip") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const num = parseInt(args[0], 10);
    let cfg = loadConfig();
    if (isNaN(num) || num < 0 || num > cfg.maxSlots) {
      return message.reply(`Usage: \`!set-vip <0-${cfg.maxSlots}>\``);
    }
    cfg.vipSize = num;
    cfg.slots = cfg.slots.map((s, idx) => ({ ...s, isVip: idx < num }));
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`👑 VIP slots set to **${num}**.`);
  }

  // Staff Manage Slots: !add-vip <slot|auto> <Team Name> <Team Tag> [@manager|ID]
  if (command === "add-vip") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotArg = (args[0] || "").toLowerCase();
    const targetSlotNum =
      slotArg && slotArg !== "auto" ? parseInt(slotArg, 10) : null;
    const managerId =
      extractId(args[args.length - 1]) || message.author.id;
    const hasIdAtEnd = Boolean(extractId(args[args.length - 1]));
    const middleArgs = args.slice(1, hasIdAtEnd ? -1 : undefined);
    const teamTag = (middleArgs[middleArgs.length - 1] || "")
      .replace(/^\[|\]$/g, "")
      .trim();
    const teamName = middleArgs.slice(0, -1).join(" ").trim();

    if (!teamName || !teamTag || (slotArg && slotArg !== "auto" && isNaN(targetSlotNum))) {
      return message.reply(
        "Usage: `!add-vip <slot|auto> <Team Name> <Team Tag> [@manager]` (e.g. `!add-vip 1 TITAN [TTN] @user`)"
      );
    }

    let cfg = loadConfig();
    const res = await assignTeamToSlot(message.guild, cfg, {
      teamName,
      teamTag,
      userId: managerId,
      targetSlotNum,
      forceVip: true,
    });
    if (!res.ok) return message.reply(`❌ ${res.reason}`);
    return message.reply(
      `👑 Added **[${teamTag}] ${teamName}** (<@${managerId}>) to VIP slot **#${res.slot.slot}**.`
    );
  }

  // Staff Manage Slots: !add-slot <slot|auto> <Team Name> <Team Tag> [@manager|ID]
  if (command === "add-slot") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotArg = (args[0] || "").toLowerCase();
    const targetSlotNum =
      slotArg && slotArg !== "auto" ? parseInt(slotArg, 10) : null;
    const managerId =
      extractId(args[args.length - 1]) || message.author.id;
    const hasIdAtEnd = Boolean(extractId(args[args.length - 1]));
    const middleArgs = args.slice(1, hasIdAtEnd ? -1 : undefined);
    const teamTag = (middleArgs[middleArgs.length - 1] || "")
      .replace(/^\[|\]$/g, "")
      .trim();
    const teamName = middleArgs.slice(0, -1).join(" ").trim();

    if (!teamName || !teamTag || (slotArg && slotArg !== "auto" && isNaN(targetSlotNum))) {
      return message.reply(
        "Usage: `!add-slot <slot|auto> <Team Name> <Team Tag> [@manager]` (e.g. `!add-slot 5 VIPER [VPR] @user`)"
      );
    }

    let cfg = loadConfig();
    const res = await assignTeamToSlot(message.guild, cfg, {
      teamName,
      teamTag,
      userId: managerId,
      targetSlotNum,
      forceVip: false,
    });
    if (!res.ok) return message.reply(`❌ ${res.reason}`);
    if (res.type === "waitlist") {
      return message.reply(
        `📋 Added **[${teamTag}] ${teamName}** to Waitlist #${res.position}.`
      );
    }
    return message.reply(
      `✅ Added **[${teamTag}] ${teamName}** (<@${managerId}>) to slot **#${res.slot.slot}**.`
    );
  }

  // Staff Manage Slots: !del-slot <slotNumber>
  if (command === "del-slot") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotNum = parseInt(args[0], 10);
    let cfg = loadConfig();
    const targetSlot = cfg.slots.find((s) => s.slot === slotNum);
    if (!targetSlot) {
      return message.reply("Usage: `!del-slot <slotNumber>`");
    }
    if (targetSlot.userId && cfg.roleId) {
      await removeScrimRoleById(message.guild, targetSlot.userId, cfg.roleId);
    }
    targetSlot.team = "";
    targetSlot.tag = "";
    targetSlot.userId = "";
    targetSlot.confirmed = false;
    cfg = promoteWaitlistIfNeeded(cfg);
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`🗑️ Cleared slot **#${slotNum}**.`);
  }

  // Staff Manage Slots: !swap-slot <slotA> <slotB>
  if (command === "swap-slot") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const numA = parseInt(args[0], 10);
    const numB = parseInt(args[1], 10);
    let cfg = loadConfig();
    const slotA = cfg.slots.find((s) => s.slot === numA);
    const slotB = cfg.slots.find((s) => s.slot === numB);
    if (!slotA || !slotB) {
      return message.reply("Usage: `!swap-slot <slotA> <slotB>`");
    }

    const temp = {
      team: slotA.team,
      tag: slotA.tag,
      userId: slotA.userId,
      confirmed: slotA.confirmed,
    };
    slotA.team = slotB.team;
    slotA.tag = slotB.tag;
    slotA.userId = slotB.userId;
    slotA.confirmed = slotB.confirmed;

    slotB.team = temp.team;
    slotB.tag = temp.tag;
    slotB.userId = temp.userId;
    slotB.confirmed = temp.confirmed;

    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`🔀 Swapped slot **#${numA}** with slot **#${numB}**.`);
  }

  if (command === "set-score") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotNum = parseInt(args[0], 10);
    const wwcd = parseInt(args[1], 10);
    const kills = parseInt(args[2], 10);
    const total = parseInt(args[3], 10);

    if (
      isNaN(slotNum) ||
      slotNum < 1 ||
      slotNum > 20 ||
      isNaN(wwcd) ||
      isNaN(kills) ||
      isNaN(total)
    ) {
      return message.reply(
        "Usage: `!set-score <slot 1-20> <wwcd> <kills> <total>`"
      );
    }

    let cfg = loadConfig();
    const targetSlot = cfg.slots[slotNum - 1];
    if (!targetSlot || !targetSlot.team) {
      return message.reply(`❌ Slot **#${slotNum}** has no team assigned.`);
    }

    targetSlot.wwcd = wwcd;
    targetSlot.kills = kills;
    targetSlot.total = total;
    cfg = saveConfig(cfg);

    return message.reply(
      `✅ Updated **${targetSlot.team}** (Slot #${slotNum}) — WWCD: **${wwcd}**, Kills: **${kills}**, Total: **${total}**.`
    );
  }

  if (command === "results") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }

    const matchNum = args[0] ? `Match ${args[0]}` : "Overall";
    const statusMsg = await message.reply(
      `📊 Preparing results for **${matchNum}**...`
    );

    let cfg = loadConfig();

    const imageAttachments = message.attachments.filter((att) =>
      att.contentType
        ? att.contentType.startsWith("image/")
        : /\.(png|jpe?g|webp|gif)$/i.test(att.name || "")
    );

    if (imageAttachments.size > 0 && Tesseract) {
      let combinedOcr = "";
      for (const att of imageAttachments.values()) {
        const res = await Tesseract.recognize(att.url, "eng").catch(() => null);
        if (res?.data?.text) combinedOcr += `\n${res.data.text}`;
      }
      updateScoresFromOcr(cfg, combinedOcr);
      cfg = saveConfig(cfg);
    }

    const rowsData = cfg.slots
      .filter((s) => s.team || s.tag)
      .slice(0, 20)
      .map((s, idx) => ({
        slot: idx + 1,
        team: s.tag
          ? `[${s.tag.replace(/^\[|\]$/g, "")}] ${s.team}`.trim()
          : s.team,
        wwcd: s.wwcd,
        place: s.place || idx + 1,
        kills: s.kills,
        total: s.total,
      }));

    const resultsCh = await resolveChannel(
      message.guild,
      cfg.resultsChannelId,
      message.channel
    );

    const renderedPng = await generateResultsImage(cfg, rowsData);
    if (renderedPng) {
      const file = new AttachmentBuilder(renderedPng, {
        name: "overall-results.png",
      });
      await resultsCh.send({
        content: `🏆 **${cfg.title} — ${matchNum.toUpperCase()} RESULTS**`,
        files: [file],
      });
      return statusMsg.edit(`✅ Results image posted in ${resultsCh}.`);
    }

    const textBoard =
      rowsData.length > 0
        ? rowsData
            .map(
              (r) =>
                `${getSlotEmoji(r.slot, cfg, false)} **${r.team}** | WWCD: ${r.wwcd} | Place: ${r.place} | Kills: ${r.kills} | Total: **${r.total}**`
            )
            .join("\n")
        : "No teams found in slots.";

    await resultsCh.send({
      content:
        `__**${cfg.title} — ${matchNum.toUpperCase()} RESULTS**__\n\n${textBoard}`.slice(
          0,
          2000
        ),
    });

    return statusMsg.edit(`✅ Results posted in ${resultsCh}.`);
  }

  const missMatch = /^miss-(\d+)$/.exec(command);
  if (missMatch) {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const matchNum = missMatch[1];
    const cfg = loadConfig();
    const unconfirmed = cfg.slots.filter(
      (s) => (s.team || s.userId) && !s.confirmed
    );
    if (unconfirmed.length === 0) {
      return message.reply(
        `✅ Match **#${matchNum}**: All claimed slots are confirmed (0 missing).`
      );
    }
    const listText = unconfirmed
      .map((s) => `${getSlotEmoji(s.slot, cfg, s.isVip)} ${formatSlotEntryText(s)}`)
      .join("\n");
    return message.reply(
      `⚠️ **Match #${matchNum} — Unconfirmed / Missing (${unconfirmed.length}):**\n${listText}`
    );
  }

  const openRoleMatch = /^open-(.+)$/.exec(command);
  const closeRoleMatch = /^close-(.+)$/.exec(command);
  if (openRoleMatch || closeRoleMatch) {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawRoleArg = (
      openRoleMatch ? openRoleMatch[1] : closeRoleMatch[1]
    ).trim();
    const roleId = extractId(rawRoleArg);
    const role = roleId
      ? message.guild.roles.cache.get(roleId)
      : message.guild.roles.cache.find(
          (r) => r.name.toLowerCase() === rawRoleArg.toLowerCase()
        );
    if (!role) return message.reply(`❌ Role \`${rawRoleArg}\` not found.`);
    await message.channel.permissionOverwrites.edit(role, {
      SendMessages: Boolean(openRoleMatch),
    });
    return message.reply(
      openRoleMatch
        ? `🔓 Channel unlocked for role ${role}.`
        : `🔒 Channel locked for role ${role}.`
    );
  }

  if (command === "open") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.enabled = true;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    const customOpen = renderCustomTemplate(cfg.openMsg, cfg);
    return message.channel.send(
      customOpen || `🟢 Registrations **OPENED** for **${cfg.title}**.`
    );
  }

  if (command === "close") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.enabled = false;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    const customClose = renderCustomTemplate(cfg.closeMsg, cfg);
    return message.channel.send(
      customClose || `🔴 Registrations **CLOSED** for **${cfg.title}**.`
    );
  }

  if (command === "scrim-slots") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.slotsMessageId = "";
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    await message.delete().catch(() => {});
  }

  if (command === "confirm-slots" || command === "confirm-open") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const minsArg = args[0] ? parseInt(args[0], 10) : 15;
    await startConfirmationPhase(message.guild, message.channel, minsArg);
    await message.delete().catch(() => {});
  }

  if (command === "confirm-close") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    await closeConfirmationPhase(message.guild, message.channel, true);
    await message.delete().catch(() => {});
  }

  if (command === "remove-role") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const cfg = loadConfig();
    const targetId = extractId(args[0]);
    if (!targetId || !cfg.roleId) {
      return message.reply("Provide valid user ID/mention and ensure role is set.");
    }
    await removeScrimRoleById(message.guild, targetId, cfg.roleId);
    return message.reply(
      `✅ Removed role <@&${cfg.roleId}> from <@${targetId}> (\`${targetId}\`).`
    );
  }

  if (command === "ping") {
    return message.reply(`Pong! Latency is **${client.ws.ping}ms**.`);
  }
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.guild || !interaction.isButton()) return;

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
    await syncSlotsBoard(interaction.guild, cfg, interaction.channel);
    return interaction.reply({
      content: `✅ Slot **${getSlotEmoji(slot.slot, cfg, slot.isVip)} (#${slot.slot})** confirmed!`,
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
      await removeScrimRoleById(interaction.guild, interaction.user.id, cfg.roleId);
    }
    slot.team = "";
    slot.tag = "";
    slot.userId = "";
    slot.confirmed = false;
    cfg = promoteWaitlistIfNeeded(cfg);
    cfg = saveConfig(cfg);
    await syncSlotsBoard(interaction.guild, cfg, interaction.channel);
    return interaction.reply({
      content: `❌ Cancelled slot **${getSlotEmoji(freedNum, cfg, false)} (#${freedNum})** and removed role.`,
      ephemeral: true,
    });
  }
});

http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ETR-Bot is active!");
  })
  .listen(process.env.PORT || 3000, () => {
    console.log(`HTTP server listening on port ${process.env.PORT || 3000}`);
  });

if (!process.env.DISCORD_TOKEN) {
  console.error("Missing DISCORD_TOKEN environment variable.");
  process.exit(1);
}

client.login(process.env.DISCORD_TOKEN);
