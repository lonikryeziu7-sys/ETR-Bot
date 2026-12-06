require("dotenv").config();
const fs = require("fs");
const path = require("path");
const http = require("http");
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  AttachmentBuilder,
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

const CONFIRM_YES_EMOJIS = new Set(["✔️", "✔", "✅"]);
const CONFIRM_NO_EMOJIS = new Set(["✖️", "✖", "❌"]);
const DEFAULT_ACCEPT_REACTION = "✅";
const DEFAULT_YES_REACTION = "✔️";
const DEFAULT_NO_REACTION = "✖️";

const RESULT_PIXEL_COORDS = {
  date: { xRatio: 0.965, yRatio: 0.042, fontSizeRatio: 0.025, align: "right" },
  leftCol: {
    startYRatio: 0.233,
    endYRatio: 0.822,
    teamXRatio: 0.068,
    wwcdXRatio: 0.302,
    placeXRatio: 0.358,
    killsXRatio: 0.418,
    totalXRatio: 0.478,
    fontSizeRatio: 0.019,
  },
  rightCol: {
    startYRatio: 0.233,
    endYRatio: 0.822,
    teamXRatio: 0.565,
    placeXRatio: 0.785,
    killsXRatio: 0.855,
    totalXRatio: 0.928,
    fontSizeRatio: 0.019,
  },
};

const pendingInputSessions = new Map();
const menuViewByMessage = new Map();
const activeConfirmMessages = new Set();

function extractEmojiNameForReaction(token) {
  if (!token) return "";
  const customMatch = /^<a?:([A-Za-z0-9_]+):(\d{17,20})>$/.exec(token.trim());
  if (customMatch) return customMatch[2];
  return token.trim();
}

function isAcceptReactionEmoji(emojiIdOrName, cfg) {
  const customId = extractEmojiNameForReaction(cfg?.acceptEmoji);
  if (customId) return emojiIdOrName === customId;
  return emojiIdOrName === DEFAULT_ACCEPT_REACTION || emojiIdOrName === "✔️" || emojiIdOrName === "✔";
}

function isConfirmReactionEmoji(emojiName, cfg) {
  if (CONFIRM_YES_EMOJIS.has(emojiName)) return true;
  const customConfirmId = extractEmojiNameForReaction(cfg?.confirmEmoji);
  return Boolean(customConfirmId && emojiName === customConfirmId);
}

function isUnconfirmReactionEmoji(emojiName, cfg) {
  if (CONFIRM_NO_EMOJIS.has(emojiName)) return true;
  const customUnconfirmId = extractEmojiNameForReaction(cfg?.unconfirmEmoji);
  return Boolean(customUnconfirmId && emojiName === customUnconfirmId);
}

function toConfirmedStyle(text, confirmBadge = "✅") {
  if (!text) return "";
  const transformed = Array.from(text)
    .map((ch) => BOLD_SANS_MAP[ch] || ch)
    .join("");
  return `**${transformed}** ${confirmBadge}`;
}

function normalizeCustomEmojiToken(raw, guild = null) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const fullCustom = /^(<a?:[A-Za-z0-9_]+:\d{17,20}>)$/.exec(trimmed);
  if (fullCustom) return fullCustom[1];

  const nameId = /^([A-Za-z0-9_]+):(\d{17,20})$/.exec(trimmed);
  if (nameId) return `<:${nameId[1]}:${nameId[2]}>`;

  const idOnly = /^(\d{17,20})$/.exec(trimmed);
  if (idOnly) {
    const emojiId = idOnly[1];
    const found = guild?.emojis?.cache?.get(emojiId);
    if (found) {
      return found.animated
        ? `<a:${found.name}:${found.id}>`
        : `<:${found.name}:${found.id}>`;
    }
    return `<:slot:${emojiId}>`;
  }

  return trimmed;
}

function getVipEmoji(cfg = null, guild = null) {
  if (cfg?.vipEmoji && cfg.vipEmoji.trim()) {
    return normalizeCustomEmojiToken(cfg.vipEmoji, guild);
  }
  return "👑";
}

function getSlotEmoji(num, cfg = null, isVipSlot = false, guild = null) {
  if (isVipSlot && cfg && !cfg.disableVipEmoji) {
    return getVipEmoji(cfg, guild);
  }
  const customMap =
    cfg?.slotEmojis && typeof cfg.slotEmojis === "object"
      ? cfg.slotEmojis
      : null;
  if (customMap && customMap[String(num)]) {
    return normalizeCustomEmojiToken(customMap[String(num)], guild);
  }
  if (num >= 1 && num <= CIRCLED_NUMBERS.length) {
    return CIRCLED_NUMBERS[num - 1];
  }
  return `**${num}.**`;
}

function getWaitlistReactionEmoji(cfg) {
  if (cfg?.waitlistEmoji && cfg.waitlistEmoji.trim()) {
    return extractEmojiNameForReaction(cfg.waitlistEmoji);
  }
  return "📋";
}

function getWaitlistDisplayEmoji(cfg, guild = null) {
  if (cfg?.waitlistEmoji && cfg.waitlistEmoji.trim()) {
    return normalizeCustomEmojiToken(cfg.waitlistEmoji, guild);
  }
  return "📋";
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

  const slotEmojis =
    safeRaw.slotEmojis &&
    typeof safeRaw.slotEmojis === "object" &&
    !Array.isArray(safeRaw.slotEmojis)
      ? safeRaw.slotEmojis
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
    waitlistOpen:
      typeof safeRaw.waitlistOpen === "boolean" ? safeRaw.waitlistOpen : true,
    automateSlots:
      typeof safeRaw.automateSlots === "boolean" ? safeRaw.automateSlots : false,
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
    waitlistRoleId:
      typeof safeRaw.waitlistRoleId === "string"
        ? safeRaw.waitlistRoleId.trim()
        : "",
    regChannelId:
      typeof safeRaw.regChannelId === "string" ? safeRaw.regChannelId.trim() : "",
    slotsChannelId:
      typeof safeRaw.slotsChannelId === "string"
        ? safeRaw.slotsChannelId.trim()
        : "",
    confirmChannelId:
      typeof safeRaw.confirmChannelId === "string"
        ? safeRaw.confirmChannelId.trim()
        : "",
    waitlistChannelId:
      typeof safeRaw.waitlistChannelId === "string"
        ? safeRaw.waitlistChannelId.trim()
        : "",
    resultsChannelId:
      typeof safeRaw.resultsChannelId === "string"
        ? safeRaw.resultsChannelId.trim()
        : "",
    staffChannelId:
      typeof safeRaw.staffChannelId === "string"
        ? safeRaw.staffChannelId.trim()
        : "",
    waitlistMessageId:
      typeof safeRaw.waitlistMessageId === "string"
        ? safeRaw.waitlistMessageId.trim()
        : "",
    slotsMessageId:
      typeof safeRaw.slotsMessageId === "string"
        ? safeRaw.slotsMessageId.trim()
        : "",
    resultFontColor:
      typeof safeRaw.resultFontColor === "string" &&
      safeRaw.resultFontColor.trim()
        ? safeRaw.resultFontColor.trim()
        : "#141414",
    acceptEmoji:
      typeof safeRaw.acceptEmoji === "string" ? safeRaw.acceptEmoji.trim() : "",
    vipEmoji: typeof safeRaw.vipEmoji === "string" ? safeRaw.vipEmoji.trim() : "",
    confirmEmoji:
      typeof safeRaw.confirmEmoji === "string" ? safeRaw.confirmEmoji.trim() : "",
    unconfirmEmoji:
      typeof safeRaw.unconfirmEmoji === "string"
        ? safeRaw.unconfirmEmoji.trim()
        : "",
    waitlistEmoji:
      typeof safeRaw.waitlistEmoji === "string"
        ? safeRaw.waitlistEmoji.trim()
        : "",
    openMsg: typeof safeRaw.openMsg === "string" ? safeRaw.openMsg : "",
    closeMsg: typeof safeRaw.closeMsg === "string" ? safeRaw.closeMsg : "",
    confirmOpenMsg:
      typeof safeRaw.confirmOpenMsg === "string" ? safeRaw.confirmOpenMsg : "",
    confirmCloseMsg:
      typeof safeRaw.confirmCloseMsg === "string"
        ? safeRaw.confirmCloseMsg
        : "",
    waitlistOpenMsg:
      typeof safeRaw.waitlistOpenMsg === "string"
        ? safeRaw.waitlistOpenMsg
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
    slotEmojis,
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

async function setRoleStateForUser(guild, userId, roleId, shouldHave) {
  if (!guild || !userId || !roleId) return false;
  const role =
    guild.roles.cache.get(roleId) ||
    (await guild.roles.fetch(roleId).catch(() => null));
  if (!role) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;

  if (shouldHave) {
    if (!member.roles.cache.has(role.id)) {
      await member.roles.add(role).catch(() => {});
    }
  } else if (member.roles.cache.has(role.id)) {
    await member.roles.remove(role).catch(() => {});
  }
  return true;
}

async function transitionUserToAcceptedSlot(guild, cfg, userId) {
  if (!userId) return;
  if (cfg.waitlistRoleId) {
    await setRoleStateForUser(guild, userId, cfg.waitlistRoleId, false);
  }
  if (cfg.roleId) {
    await setRoleStateForUser(guild, userId, cfg.roleId, true);
  }
}

async function transitionUserToWaitlist(guild, cfg, userId) {
  if (!userId) return;
  if (cfg.roleId) {
    await setRoleStateForUser(guild, userId, cfg.roleId, false);
  }
  if (cfg.waitlistRoleId) {
    await setRoleStateForUser(guild, userId, cfg.waitlistRoleId, true);
  }
}

async function clearAllScrimRolesForUser(guild, cfg, userId) {
  if (!userId) return;
  if (cfg.roleId) {
    await setRoleStateForUser(guild, userId, cfg.roleId, false);
  }
  if (cfg.waitlistRoleId) {
    await setRoleStateForUser(guild, userId, cfg.waitlistRoleId, false);
  }
}

function formatSlotEntryText(s, cfg = null, guild = null) {
  const rawLabel = s.tag
    ? `[${s.tag.replace(/^\[|\]$/g, "")}] ${s.team}`.trim()
    : s.team;
  const badge = cfg?.confirmEmoji
    ? normalizeCustomEmojiToken(cfg.confirmEmoji, guild)
    : "✅";
  const displayTeam = s.confirmed ? toConfirmedStyle(rawLabel, badge) : rawLabel;
  const vipTag = s.isVip ? " [VIP]" : "";
  const userPart = s.userId ? `<@${s.userId}>` : "";
  return `${displayTeam}${vipTag} ${userPart}`.trim();
}

function formatWaitlistLines(cfg) {
  const lines = [`__**${cfg.title} — WAITLIST**__`, ""];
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
  return lines.join("\n").slice(0, 2000);
}

function buildSlotsPlainMessage(cfg, guild = null) {
  const lines = [`__**${cfg.title} ${cfg.maxSlots} SLOT**__`, ""];

  for (const s of cfg.slots) {
    const emoji = getSlotEmoji(s.slot, cfg, s.isVip, guild);
    if (s.team || s.userId) {
      lines.push(`${emoji} ${formatSlotEntryText(s, cfg, guild)}`);
    } else if (s.isVip) {
      lines.push(`${emoji} - [VIP]`);
    } else {
      lines.push(`${emoji} -`);
    }
  }

  if (cfg.waitlistEnabled && !cfg.waitlistChannelId) {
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

async function applyWaitlistReactionToMessage(msg, cfg) {
  const rxEmoji = getWaitlistReactionEmoji(cfg);
  await msg.react(rxEmoji).catch(async () => {
    await msg.react("📋").catch(() => {});
  });
}

async function syncWaitlistChannel(guild, cfg, fallbackChannel = null) {
  if (!cfg.waitlistEnabled) return cfg;
  const wlChannel = await resolveChannel(
    guild,
    cfg.waitlistChannelId,
    fallbackChannel
  );
  if (!wlChannel || !cfg.waitlistChannelId) return cfg;

  const badge = getWaitlistDisplayEmoji(cfg, guild);
  const intro = renderCustomTemplate(cfg.waitlistOpenMsg, cfg);
  const content =
    `${intro ? `${intro}\n\n` : ""}${formatWaitlistLines(cfg)}\n\n` +
    (cfg.waitlistOpen
      ? `React with ${badge} to join or leave the waitlist.`
      : `🔴 Waitlist is currently closed.`).slice(0, 2000);

  if (cfg.waitlistMessageId) {
    const existingMsg = await wlChannel.messages
      .fetch(cfg.waitlistMessageId)
      .catch(() => null);
    if (existingMsg) {
      await existingMsg.edit({ content, embeds: [] }).catch(() => {});
      if (cfg.waitlistOpen) {
        await applyWaitlistReactionToMessage(existingMsg, cfg);
      }
      return cfg;
    }
  }

  const sent = await wlChannel.send({ content });
  cfg.waitlistMessageId = sent.id;
  cfg = saveConfig(cfg);
  if (cfg.waitlistOpen) {
    await applyWaitlistReactionToMessage(sent, cfg);
  }
  return cfg;
}

async function syncSlotsBoard(guild, cfg, fallbackChannel = null) {
  const targetChannel = await resolveChannel(
    guild,
    cfg.slotsChannelId,
    fallbackChannel
  );
  if (targetChannel) {
    const content = buildSlotsPlainMessage(cfg, guild);

    if (cfg.slotsMessageId) {
      const existingMsg = await targetChannel.messages
        .fetch(cfg.slotsMessageId)
        .catch(() => null);
      if (existingMsg) {
        await existingMsg.edit({ content, embeds: [] }).catch(() => {});
      } else {
        const sent = await targetChannel.send({ content });
        cfg.slotsMessageId = sent.id;
        cfg = saveConfig(cfg);
      }
    } else {
      const sent = await targetChannel.send({ content });
      cfg.slotsMessageId = sent.id;
      cfg = saveConfig(cfg);
    }
  }

  cfg = await syncWaitlistChannel(guild, cfg, fallbackChannel);
  return cfg;
}

async function promoteWaitlistIfNeeded(guild, cfg) {
  if (!cfg.waitlistEnabled) return cfg;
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
    await transitionUserToAcceptedSlot(guild, cfg, nextTeam.userId);
  }
  return cfg;
}

async function assignTeamToSlot(
  guild,
  cfg,
  { teamName, teamTag, userId, targetSlotNum = null, forceVip = false }
) {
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
    chosenSlot = cfg.slots.find((s) => !s.isVip && !s.team && !s.userId) || null;
  }

  if (chosenSlot) {
    chosenSlot.team = teamName;
    chosenSlot.tag = teamTag;
    chosenSlot.userId = userId;
    chosenSlot.confirmed = false;

    await transitionUserToAcceptedSlot(guild, cfg, userId);

    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(guild, cfg, null);
    return { ok: true, type: "slot", slot: chosenSlot, cfg };
  }

  if (cfg.waitlistEnabled) {
    cfg.waitlist.push({ team: teamName, tag: teamTag, userId });
    await transitionUserToWaitlist(guild, cfg, userId);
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
          `1️⃣ **Scrim ID:** \`${cfg.scrimId}\`\n` +
          `2️⃣ **Name of Scrim:** \`${cfg.title}\`\n` +
          `3️⃣ **Lobby Size:** \`${cfg.maxSlots}\`\n` +
          `4️⃣ **VIP Size:** \`${cfg.vipSize}\`\n` +
          `5️⃣ **Start Slot:** \`${cfg.startSlot}\`\n` +
          `6️⃣ **Auto-Accept %register:** \`${cfg.automateSlots ? "YES (Auto)" : "NO (Staff Reaction)"}\`\n` +
          `> When NO, staff accepts teams by reacting with ${cfg.acceptEmoji || DEFAULT_ACCEPT_REACTION} on \`%register\`.\n\n` +
          `7️⃣ **Disable VIP Emoji (Slot):** \`${cfg.disableVipEmoji ? "YES" : "NO"}\`\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x0ea5e9);
  }

  if (view === "channels") {
    return new EmbedBuilder()
      .setTitle(`📺 Channels Menu (${cfg.title})`)
      .setDescription(
        "*(React to set where each message goes — mention `#channel` or paste ID)*\n\n" +
          `1️⃣ **Registration Open/Close Channel:** ${cfg.regChannelId ? `<#${cfg.regChannelId}>` : "Current"}\n` +
          `2️⃣ **Slots List Channel:** ${cfg.slotsChannelId ? `<#${cfg.slotsChannelId}>` : "Current"}\n` +
          `3️⃣ **Confirmations Open/Close Channel:** ${cfg.confirmChannelId ? `<#${cfg.confirmChannelId}>` : "Same as Slots"}\n` +
          `4️⃣ **Waitlist Channel:** ${cfg.waitlistChannelId ? `<#${cfg.waitlistChannelId}>` : "Same as Slots"}\n` +
          `5️⃣ **Results Channel:** ${cfg.resultsChannelId ? `<#${cfg.resultsChannelId}>` : "Current"}\n` +
          `6️⃣ **Staff / Logs Channel:** ${cfg.staffChannelId ? `<#${cfg.staffChannelId}>` : "Not set"}\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x2563eb);
  }

  if (view === "emojis") {
    return new EmbedBuilder()
      .setTitle(`🎨 Emojis & Results Style (${cfg.title})`)
      .setDescription(
        "*(React to change any reaction emoji or result style anytime)*\n\n" +
          `1️⃣ **Team Accept Reaction Emoji:** ${cfg.acceptEmoji || DEFAULT_ACCEPT_REACTION}\n` +
          `2️⃣ **Slot Confirm Emoji:** ${cfg.confirmEmoji || DEFAULT_YES_REACTION}\n` +
          `3️⃣ **Slot Unconfirm Emoji:** ${cfg.unconfirmEmoji || DEFAULT_NO_REACTION}\n` +
          `4️⃣ **VIP Slot Emoji:** ${cfg.vipEmoji || "👑"}\n` +
          `5️⃣ **Waitlist Reaction Emoji:** ${cfg.waitlistEmoji || "📋"}\n` +
          `6️⃣ **Results Font Color:** \`${cfg.resultFontColor}\`\n\n` +
          `◀️ **Back to Management** • 🔄 **Refresh**`
      )
      .setColor(0x10b981);
  }

  if (view === "messages") {
    return new EmbedBuilder()
      .setTitle(`💬 Messages Menu (${cfg.title})`)
      .setDescription(
        "*(React to set custom message text in next message)*\n\n" +
          `1️⃣ **Open Registration Msg:** ${cfg.openMsg ? `\`${cfg.openMsg.slice(0, 60)}\`` : "Default"}\n` +
          `2️⃣ **Close Registration Msg:** ${cfg.closeMsg ? `\`${cfg.closeMsg.slice(0, 60)}\`` : "Default"}\n` +
          `3️⃣ **Confirm Open Msg:** ${cfg.confirmOpenMsg ? `\`${cfg.confirmOpenMsg.slice(0, 60)}\`` : "Default"}\n` +
          `4️⃣ **Confirm Close Msg:** ${cfg.confirmCloseMsg ? `\`${cfg.confirmCloseMsg.slice(0, 60)}\`` : "Default"}\n` +
          `5️⃣ **Waitlist Open Msg:** ${cfg.waitlistOpenMsg ? `\`${cfg.waitlistOpenMsg.slice(0, 60)}\`` : "Default"}\n\n` +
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

  const templateStatus = fs.existsSync(TEMPLATE_PATH) ? "Saved" : "Not uploaded";

  return new EmbedBuilder()
    .setTitle(`🛠️ Management Panel (${cfg.title})`)
    .setDescription(
      "*(React with number emoji to configure)*\n\n" +
        `0️⃣ **Registration Status:** \`${cfg.enabled ? "ON" : "OFF"}\`\n` +
        `1️⃣ **General** — Scrim ID, Name, Lobby Size (\`${cfg.maxSlots}\`), VIP (\`${cfg.vipSize}\`), Accept Mode (\`${cfg.automateSlots ? "Auto" : "Reaction"}\`)\n` +
        `2️⃣ **Accepted Role** — ${cfg.roleId ? `<@&${cfg.roleId}>` : "Not set"}\n` +
        `3️⃣ **Channels** — Reg, Slots, Confirm, Waitlist, Results, Staff\n` +
        `4️⃣ **Schedule (${cfg.timezone})** — \`${formatScheduleLabel(cfg)}\`\n` +
        `5️⃣ **Messages** — Open/Close texts for Reg, Confirm & Waitlist\n` +
        `6️⃣ **Waitlist** — \`${cfg.waitlistEnabled ? `ON (${cfg.waitlist.length})` : "OFF"}\`\n` +
        `7️⃣ **Emojis & Results** — Accept (${cfg.acceptEmoji || DEFAULT_ACCEPT_REACTION}), Confirm, VIP, Waitlist, Template (\`${templateStatus}\`)\n` +
        `8️⃣ **Waitlist Role** — ${cfg.waitlistRoleId ? `<@&${cfg.waitlistRoleId}>` : "Not set"}\n` +
        `9️⃣ **Reset Slots** — Clear all claimed slots & waitlist\n` +
        `🔟 **Publish / Sync Boards** — Post or update slots & waitlist`
    )
    .setColor(0x2563eb);
}

function getReactionsForView(view) {
  if (view === "general") {
    return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", BACK_EMOJI, REFRESH_EMOJI];
  }
  if (view === "channels" || view === "emojis") {
    return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", BACK_EMOJI, REFRESH_EMOJI];
  }
  if (view === "messages") {
    return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", BACK_EMOJI, REFRESH_EMOJI];
  }
  if (view === "schedule") {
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

async function reactConfirmPair(message, cfg) {
  const customYesId = extractEmojiNameForReaction(cfg?.confirmEmoji);
  const customNoId = extractEmojiNameForReaction(cfg?.unconfirmEmoji);

  if (customYesId) {
    await message.react(customYesId).catch(async () => {
      await message.react(DEFAULT_YES_REACTION).catch(() => {});
    });
  } else {
    await message.react(DEFAULT_YES_REACTION).catch(() => {});
  }

  if (customNoId) {
    await message.react(customNoId).catch(async () => {
      await message.react(DEFAULT_NO_REACTION).catch(() => {});
    });
  } else {
    await message.react(DEFAULT_NO_REACTION).catch(() => {});
  }
}

async function announceRegistrationState(guild, cfg, isOpen, fallbackChannel = null) {
  const regCh = await resolveChannel(guild, cfg.regChannelId, fallbackChannel);
  if (!regCh) return;

  if (isOpen) {
    const customOpen = renderCustomTemplate(cfg.openMsg, cfg);
    await regCh.send(
      customOpen ||
        `🟢 Registrations **OPENED** for **${cfg.title}**!\n` +
          `Format:\n\`\`\`\n%register\nTeam Name\nTeam Tag\n@manager\n\`\`\``
    );
  } else {
    const customClose = renderCustomTemplate(cfg.closeMsg, cfg);
    await regCh.send(
      customClose || `🔴 Registrations **CLOSED** for **${cfg.title}**.`
    );
  }
}

async function startConfirmationPhase(guild, channel, minutes = 15) {
  let cfg = loadConfig();
  const safeMins =
    Number.isFinite(minutes) && minutes >= 1 && minutes <= 240 ? minutes : 15;
  cfg.confirmActive = true;
  cfg.confirmMinutes = safeMins;
  cfg.confirmDeadline = Date.now() + safeMins * 60 * 1000;
  cfg = saveConfig(cfg);

  const slotsCh = await resolveChannel(guild, cfg.slotsChannelId, channel);
  const confirmCh = await resolveChannel(
    guild,
    cfg.confirmChannelId || cfg.slotsChannelId,
    channel
  );

  cfg = await syncSlotsBoard(guild, cfg, slotsCh);

  if (cfg.slotsMessageId && slotsCh) {
    const slotsMsg = await slotsCh.messages
      .fetch(cfg.slotsMessageId)
      .catch(() => null);
    if (slotsMsg) {
      activeConfirmMessages.add(slotsMsg.id);
      await reactConfirmPair(slotsMsg, cfg);
    }
  }

  const unixDeadline = Math.floor(cfg.confirmDeadline / 1000);
  const customText = renderCustomTemplate(cfg.confirmOpenMsg, cfg, {
    minutes: safeMins,
    deadlineUnix: unixDeadline,
  });

  const yesLabel = cfg.confirmEmoji
    ? normalizeCustomEmojiToken(cfg.confirmEmoji, guild)
    : DEFAULT_YES_REACTION;
  const noLabel = cfg.unconfirmEmoji
    ? normalizeCustomEmojiToken(cfg.unconfirmEmoji, guild)
    : DEFAULT_NO_REACTION;

  const body =
    customText ||
    `⏳ **SLOT CONFIRMATION STARTED** (${safeMins} min — deadline <t:${unixDeadline}:R>)\n` +
      `React with **${yesLabel}** to confirm your slot or **${noLabel}** to cancel and remove your role.`;

  if (confirmCh) {
    const confirmMsg = await confirmCh.send({
      content: body.slice(0, 2000),
    });
    activeConfirmMessages.add(confirmMsg.id);
    await reactConfirmPair(confirmMsg, cfg);
  }

  return cfg;
}

async function closeConfirmationPhase(guild, channel, removeUnconfirmed = true) {
  let cfg = loadConfig();

  if (removeUnconfirmed) {
    for (const s of cfg.slots) {
      if ((s.team || s.userId) && !s.confirmed) {
        if (s.userId) {
          await clearAllScrimRolesForUser(guild, cfg, s.userId);
        }
        s.team = "";
        s.tag = "";
        s.userId = "";
        s.confirmed = false;
      }
    }
  }

  cfg = await promoteWaitlistIfNeeded(guild, cfg);
  cfg.confirmActive = false;
  cfg.confirmDeadline = 0;
  cfg = saveConfig(cfg);
  cfg = await syncSlotsBoard(guild, cfg, channel);

  const confirmCh = await resolveChannel(
    guild,
    cfg.confirmChannelId || cfg.slotsChannelId,
    channel
  );
  const customClose = renderCustomTemplate(cfg.confirmCloseMsg, cfg);
  const closeBody =
    customClose ||
    `🔒 **SLOT CONFIRMATION CLOSED** for **${cfg.title}**. Unconfirmed slots were cleared and replaced from waitlist if available.`;

  if (confirmCh) {
    await confirmCh.send({ content: closeBody.slice(0, 2000) });
  }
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
      await announceRegistrationState(guild, cfg, windowState, null);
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

function getResultsRowPixels(slotNumber, width, height) {
  const isRightCol = slotNumber > 10;
  const zeroBasedIndex = isRightCol ? slotNumber - 11 : slotNumber - 1;
  const rowsInCol = 10;
  const col = isRightCol
    ? RESULT_PIXEL_COORDS.rightCol
    : RESULT_PIXEL_COORDS.leftCol;

  const startY = height * col.startYRatio;
  const endY = height * col.endYRatio;
  const stepY = (endY - startY) / (rowsInCol - 1);

  return {
    isRightCol,
    teamX: Math.round(width * col.teamXRatio),
    wwcdX: col.wwcdXRatio ? Math.round(width * col.wwcdXRatio) : null,
    placeX: Math.round(width * col.placeXRatio),
    killsX: Math.round(width * col.killsXRatio),
    totalX: Math.round(width * col.totalXRatio),
    y: Math.round(startY + zeroBasedIndex * stepY),
    fontSize: Math.max(14, Math.round(height * col.fontSizeRatio)),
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

  const fontColor = cfg.resultFontColor || "#141414";

  ctx.save();
  ctx.fillStyle = fontColor;
  ctx.font = `bold ${Math.round(
    image.height * RESULT_PIXEL_COORDS.date.fontSizeRatio
  )}px sans-serif`;
  ctx.textAlign = RESULT_PIXEL_COORDS.date.align || "right";
  ctx.textBaseline = "middle";
  ctx.fillText(
    dateStr,
    Math.round(image.width * RESULT_PIXEL_COORDS.date.xRatio),
    Math.round(image.height * RESULT_PIXEL_COORDS.date.yRatio)
  );
  ctx.restore();

  for (const item of rowsData) {
    if (!item || !item.team || item.slot < 1 || item.slot > 20) continue;
    const px = getResultsRowPixels(item.slot, image.width, image.height);

    ctx.save();
    ctx.fillStyle = fontColor;
    ctx.font = `bold ${px.fontSize}px sans-serif`;
    ctx.textBaseline = "middle";

    ctx.textAlign = "left";
    const cleanTeam = String(item.team)
      .replace(/^\[[^\]]+\]\s*/, "")
      .trim()
      .toUpperCase();
    ctx.fillText(cleanTeam, px.teamX, px.y);

    if (!px.isRightCol && px.wwcdX && Number(item.wwcd) > 0) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#d97706";
      ctx.fillText(
        Number(item.wwcd) > 1 ? `WWCD x${item.wwcd}` : "WWCD",
        px.wwcdX,
        px.y
      );
      ctx.fillStyle = fontColor;
    }

    ctx.textAlign = "center";
    if (item.place !== undefined && item.place !== null) {
      ctx.fillText(String(item.place), px.placeX, px.y);
    }
    if (item.kills !== undefined && item.kills !== null) {
      ctx.fillText(String(item.kills), px.killsX, px.y);
    }
    if (item.total !== undefined && item.total !== null) {
      ctx.fillText(String(item.total), px.totalX, px.y);
    }

    ctx.restore();
  }

  return canvas.toBuffer("image/png");
}

function buildResultsSummaryMessage(cfg, rowsData, matchNum) {
  const sorted = [...rowsData].sort(
    (a, b) => Number(b.total || 0) - Number(a.total || 0)
  );
  const medals = ["🥇", "🥈", "🥉"];
  const topLines = sorted.slice(0, 3).map((r, idx) => {
    const cleanTeam = String(r.team)
      .replace(/^\[[^\]]+\]\s*/, "")
      .trim();
    return `${medals[idx]} **${cleanTeam}** (${r.total} pts)`;
  });

  const roleMention = cfg.roleId ? `<@&${cfg.roleId}>` : "";
  const parts = [
    `**RESULTS OF ${cfg.title.toUpperCase()} — ${matchNum.toUpperCase()}**`,
    topLines.length > 0 ? topLines.join("\n") : "",
    roleMention,
  ].filter(Boolean);

  return parts.join("\n\n").slice(0, 2000);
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

    const lineIdx = rawLines.findIndex(
      (line) =>
        (tagClean &&
          tagClean.length >= 2 &&
          line.toLowerCase().includes(tagClean)) ||
        (teamClean &&
          teamClean.length >= 2 &&
          line.toLowerCase().includes(teamClean))
    );

    if (lineIdx !== -1) {
      const combinedSnippet = `${rawLines[lineIdx]} ${rawLines[lineIdx + 1] || ""}`;
      const nums = (combinedSnippet.match(/\d+/g) || []).map(Number);

      if (nums.length >= 3) {
        s.place += nums[nums.length - 3];
        s.kills += nums[nums.length - 2];
        s.total += nums[nums.length - 1];
      } else if (nums.length === 2) {
        s.kills += nums[0];
        s.total += nums[1];
      } else if (nums.length === 1) {
        s.total += nums[0];
      }

      if (/wwcd|chicken|winner/i.test(combinedSnippet)) {
        s.wwcd += 1;
      }
    }
  }
}

async function saveTemplateFromAttachment(attachment) {
  const res = await fetch(attachment.url);
  if (!res.ok) {
    throw new Error(`Failed to download template image (${res.status})`);
  }
  const arrayBuf = await res.arrayBuffer();
  fs.writeFileSync(TEMPLATE_PATH, Buffer.from(arrayBuf));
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

  if (msg.partial) {
    await msg.fetch().catch(() => {});
  }

  const emoji = reaction.emoji.id || reaction.emoji.name;
  let cfg = loadConfig();

  // 1) Staff reaction to accept a %register message
  if (
    msg.content &&
    msg.content.trimStart().toLowerCase().startsWith("%register") &&
    isAcceptReactionEmoji(emoji, cfg)
  ) {
    const staffMember = await msg.guild.members.fetch(user.id).catch(() => null);
    if (
      !staffMember ||
      !staffMember.permissions.has(PermissionsBitField.Flags.ManageGuild)
    ) {
      await reaction.users.remove(user.id).catch(() => {});
      return;
    }

    const parsed = parseRegisterMessage(msg.content.trimStart());
    if (!parsed) {
      await msg.reply("❌ Invalid `%register` format on this message.");
      return;
    }

    const alreadyInSlot = cfg.slots.find((s) => s.userId === parsed.managerId);
    const alreadyInWaitlist = cfg.waitlist.find(
      (w) => w.userId === parsed.managerId
    );
    if (alreadyInSlot || alreadyInWaitlist) {
      return;
    }

    const result = await assignTeamToSlot(msg.guild, cfg, {
      teamName: parsed.teamName,
      teamTag: parsed.teamTag,
      userId: parsed.managerId,
      targetSlotNum: null,
      forceVip: false,
    });

    if (!result.ok) {
      await msg.reply(`❌ ${result.reason}`);
      return;
    }

    if (result.type === "waitlist") {
      await msg.reply(
        `📋 Accepted **[${parsed.teamTag}] ${parsed.teamName}** (<@${parsed.managerId}>) into **Waitlist #${result.position}**.`
      );
    } else {
      const slotEmoji = getSlotEmoji(
        result.slot.slot,
        result.cfg,
        result.slot.isVip,
        msg.guild
      );
      await msg.reply(
        `✅ Accepted **[${parsed.teamTag}] ${parsed.teamName}** (<@${parsed.managerId}>) in slot **${slotEmoji} (#${result.slot.slot})**!`
      );
    }
    return;
  }

  // 2) Waitlist reaction join/leave
  const waitlistRx = getWaitlistReactionEmoji(cfg);
  if (
    cfg.waitlistEnabled &&
    cfg.waitlistOpen &&
    msg.id === cfg.waitlistMessageId &&
    emoji === waitlistRx
  ) {
    await reaction.users.remove(user.id).catch(() => {});

    const existingIdx = cfg.waitlist.findIndex((w) => w.userId === user.id);
    if (existingIdx !== -1) {
      cfg.waitlist.splice(existingIdx, 1);
      await setRoleStateForUser(msg.guild, user.id, cfg.waitlistRoleId, false);
      cfg = saveConfig(cfg);
      cfg = await syncWaitlistChannel(msg.guild, cfg);
      const notice = await msg.channel.send(
        `➖ <@${user.id}> left the **Waitlist**.`
      );
      setTimeout(() => notice.delete().catch(() => {}), 4000);
      return;
    }

    const member = await msg.guild.members.fetch(user.id).catch(() => null);
    const displayName = member?.displayName || user.username;
    cfg.waitlist.push({
      team: displayName,
      tag: "",
      userId: user.id,
    });
    await transitionUserToWaitlist(msg.guild, cfg, user.id);
    cfg = saveConfig(cfg);
    cfg = await syncWaitlistChannel(msg.guild, cfg);

    const notice = await msg.channel.send(
      `📋 <@${user.id}> added to **Waitlist #${cfg.waitlist.length}**!`
    );
    setTimeout(() => notice.delete().catch(() => {}), 4000);
    return;
  }

  // 3) Slot confirmation / unconfirmation reactions
  const isConfirmAction = isConfirmReactionEmoji(emoji, cfg);
  const isUnconfirmAction = isUnconfirmReactionEmoji(emoji, cfg);

  const isConfirmMsg =
    activeConfirmMessages.has(msg.id) ||
    (cfg.confirmActive &&
      (isConfirmAction || isUnconfirmAction) &&
      (msg.id === cfg.slotsMessageId || msg.author?.id === client.user.id));

  if (isConfirmMsg && (isConfirmAction || isUnconfirmAction)) {
    await reaction.users.remove(user.id).catch(() => {});
    const slot = cfg.slots.find((s) => s.userId === user.id);
    if (!slot) {
      const notice = await msg.channel.send(
        `❌ <@${user.id}> You do not have an active claimed slot in the list.`
      );
      setTimeout(() => notice.delete().catch(() => {}), 4000);
      return;
    }

    if (isConfirmAction) {
      slot.confirmed = true;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      const notice = await msg.channel.send(
        `✅ <@${user.id}> Confirmed slot **${getSlotEmoji(slot.slot, cfg, slot.isVip, msg.guild)} (#${slot.slot})**!`
      );
      setTimeout(() => notice.delete().catch(() => {}), 4000);
      return;
    }

    if (isUnconfirmAction) {
      const freedNum = slot.slot;
      await clearAllScrimRolesForUser(msg.guild, cfg, user.id);
      slot.team = "";
      slot.tag = "";
      slot.userId = "";
      slot.confirmed = false;
      cfg = await promoteWaitlistIfNeeded(msg.guild, cfg);
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      const notice = await msg.channel.send(
        `❌ <@${user.id}> Cancelled slot **${getSlotEmoji(freedNum, cfg, false, msg.guild)} (#${freedNum})** and updated waitlist.`
      );
      setTimeout(() => notice.delete().catch(() => {}), 4000);
      return;
    }
  }

  // 4) Management Panel (!init / !config)
  const view = menuViewByMessage.get(msg.id);
  if (!view) return;

  const member = await msg.guild.members.fetch(user.id).catch(() => null);
  if (!member || !member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    return;
  }

  await reaction.users.remove(user.id).catch(() => {});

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
      await announceRegistrationState(msg.guild, cfg, cfg.enabled, msg.channel);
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
        "mention `@role` or paste **Accepted Role ID**:",
        async (val) => {
          const rid = extractId(val);
          if (!rid) return "❌ Invalid Role ID.";
          cfg = loadConfig();
          cfg.roleId = rid;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "main");
          return `✅ Accepted role set to <@&${rid}>.`;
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
      cfg.waitlistOpen = cfg.waitlistEnabled;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "main");
      return;
    }
    if (emoji === "7️⃣") {
      await renderReactionConfigMessage(msg, "emojis");
      return;
    }
    if (emoji === "8️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "mention `@role` or paste **Waitlist Role ID** (or `none`):",
        async (val) => {
          cfg = loadConfig();
          if (val.toLowerCase() === "none") {
            cfg.waitlistRoleId = "";
            cfg = saveConfig(cfg);
            await renderReactionConfigMessage(msg, "main");
            return "✅ Waitlist role cleared.";
          }
          const rid = extractId(val);
          if (!rid) return "❌ Invalid Role ID.";
          cfg.waitlistRoleId = rid;
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "main");
          return `✅ Waitlist role set to <@&${rid}>.`;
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
      cfg.waitlistMessageId = "";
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
      cfg.disableVipEmoji = !cfg.disableVipEmoji;
      cfg = saveConfig(cfg);
      await syncSlotsBoard(msg.guild, cfg, msg.channel);
      await renderReactionConfigMessage(msg, "general");
    }
  }

  if (view === "channels") {
    const mapCh = {
      "1️⃣": ["regChannelId", "Registration Open/Close Channel"],
      "2️⃣": ["slotsChannelId", "Slots List Channel"],
      "3️⃣": ["confirmChannelId", "Confirmations Channel"],
      "4️⃣": ["waitlistChannelId", "Waitlist Channel"],
      "5️⃣": ["resultsChannelId", "Results Channel"],
      "6️⃣": ["staffChannelId", "Staff / Logs Channel"],
    };
    if (mapCh[emoji]) {
      const [field, label] = mapCh[emoji];
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        `mention \`#channel\` or paste **Channel ID** for **${label}** (or \`none\`):`,
        async (val) => {
          cfg = loadConfig();
          if (val.toLowerCase() === "none") {
            cfg[field] = "";
            if (field === "waitlistChannelId") cfg.waitlistMessageId = "";
            cfg = saveConfig(cfg);
            await syncSlotsBoard(msg.guild, cfg, msg.channel);
            await renderReactionConfigMessage(msg, "channels");
            return `✅ ${label} cleared.`;
          }
          const cid = extractId(val);
          if (!cid) return "❌ Invalid Channel ID.";
          cfg[field] = cid;
          if (field === "slotsChannelId") cfg.slotsMessageId = "";
          if (field === "waitlistChannelId") cfg.waitlistMessageId = "";
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "channels");
          return `✅ ${label} set to <#${cid}>.`;
        }
      );
    }
  }

  if (view === "emojis") {
    if (emoji === "1️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "send the new **Team Accept Reaction Emoji** (e.g. `✅` or `<:accept:123456789>`):",
        async (val) => {
          cfg = loadConfig();
          cfg.acceptEmoji = normalizeCustomEmojiToken(val, msg.guild);
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "emojis");
          return `✅ Team Accept Reaction Emoji set to ${cfg.acceptEmoji}.`;
        }
      );
    } else if (emoji === "2️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "send the new **Slot Confirm Emoji** (e.g. `✔️` or `<:yes:123456789>`):",
        async (val) => {
          cfg = loadConfig();
          cfg.confirmEmoji = normalizeCustomEmojiToken(val, msg.guild);
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "emojis");
          return `✅ Slot Confirm Emoji set to ${cfg.confirmEmoji}.`;
        }
      );
    } else if (emoji === "3️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "send the new **Slot Unconfirm Emoji** (e.g. `✖️` or `<:no:123456789>`):",
        async (val) => {
          cfg = loadConfig();
          cfg.unconfirmEmoji = normalizeCustomEmojiToken(val, msg.guild);
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "emojis");
          return `✅ Slot Unconfirm Emoji set to ${cfg.unconfirmEmoji}.`;
        }
      );
    } else if (emoji === "4️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "send the new **VIP Slot Emoji** (e.g. `👑` or `<:vip:123456789>`):",
        async (val) => {
          cfg = loadConfig();
          cfg.vipEmoji = normalizeCustomEmojiToken(val, msg.guild);
          cfg.disableVipEmoji = false;
          cfg = saveConfig(cfg);
          await syncSlotsBoard(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "emojis");
          return `👑 VIP Slot Emoji set to ${cfg.vipEmoji}.`;
        }
      );
    } else if (emoji === "5️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "send the new **Waitlist Reaction Emoji** (e.g. `📋` or `<:wl:123456789>`):",
        async (val) => {
          cfg = loadConfig();
          cfg.waitlistEmoji = normalizeCustomEmojiToken(val, msg.guild);
          cfg.waitlistMessageId = "";
          cfg = saveConfig(cfg);
          await syncWaitlistChannel(msg.guild, cfg, msg.channel);
          await renderReactionConfigMessage(msg, "emojis");
          return `📋 Waitlist Reaction Emoji set to ${cfg.waitlistEmoji}.`;
        }
      );
    } else if (emoji === "6️⃣") {
      await promptTextSetting(
        msg.channel,
        user.id,
        msg,
        "enter **Result Font Color** hex (e.g. `#141414` or `#ffffff`):",
        async (val) => {
          cfg = loadConfig();
          cfg.resultFontColor = val || "#141414";
          cfg = saveConfig(cfg);
          await renderReactionConfigMessage(msg, "emojis");
          return `✅ Result Font Color set to \`${cfg.resultFontColor}\`.`;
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
      "5️⃣": ["waitlistOpenMsg", "Waitlist Open Msg"],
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

  if (trimmedStart.toLowerCase().startsWith("%register")) {
    let cfg = loadConfig();

    if (cfg.regChannelId && message.channel.id !== cfg.regChannelId) {
      return message.reply(
        `❌ Please send your registration in <#${cfg.regChannelId}>.`
      );
    }

    const parsed = parseRegisterMessage(trimmedStart);
    if (!parsed) {
      return message.reply(
        "❌ Invalid registration format! Use:\n" +
          "```\n" +
          "%register\n" +
          "Team Name\n" +
          "Team Tag\n" +
          "@manager\n" +
          "```"
      );
    }

    if (!cfg.enabled) {
      return message.reply("❌ Registrations are currently closed.");
    }

    const managerMember = await message.guild.members
      .fetch(parsed.managerId)
      .catch(() => null);

    if (!managerMember) {
      return message.reply("❌ Mentioned manager was not found in this server.");
    }

    // If automateSlots is OFF (default), bot adds the Accept Reaction so staff accepts with 1 click
    if (!cfg.automateSlots) {
      const acceptRx =
        extractEmojiNameForReaction(cfg.acceptEmoji) || DEFAULT_ACCEPT_REACTION;
      await message.react(acceptRx).catch(async () => {
        await message.react(DEFAULT_ACCEPT_REACTION).catch(() => {});
      });
      return;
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

    const slotEmoji = getSlotEmoji(
      result.slot.slot,
      result.cfg,
      result.slot.isVip,
      message.guild
    );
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

  if (command === "set-template") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const att = message.attachments.find((a) =>
      a.contentType
        ? a.contentType.startsWith("image/")
        : /\.(png|jpe?g|webp)$/i.test(a.name || "")
    );
    if (!att) {
      return message.reply(
        "Attach your results table image and run `!set-template`."
      );
    }
    try {
      await saveTemplateFromAttachment(att);
      return message.reply(
        "✅ Your results table (`template.png`) is saved! Now attach match screenshots with `!results` to generate the image."
      );
    } catch (err) {
      return message.reply(`❌ Could not save template: \`${err.message}\``);
    }
  }

  if (command === "set-accept-emoji") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawEmoji = args.join(" ").trim();
    if (!rawEmoji) {
      return message.reply("Usage: `!set-accept-emoji <emoji ose :id:>`");
    }
    const formatted = normalizeCustomEmojiToken(rawEmoji, message.guild);
    let cfg = loadConfig();
    cfg.acceptEmoji = formatted;
    cfg = saveConfig(cfg);
    return message.reply(`✅ Team Accept Reaction Emoji set to ${formatted}.`);
  }

  if (command === "set-vip-emoji") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawEmoji = args.join(" ").trim();
    if (!rawEmoji) {
      return message.reply("Usage: `!set-vip-emoji <emoji ose :id:>`");
    }
    const formatted = normalizeCustomEmojiToken(rawEmoji, message.guild);
    let cfg = loadConfig();
    cfg.vipEmoji = formatted;
    cfg.disableVipEmoji = false;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`👑 VIP slot emoji set to ${formatted}.`);
  }

  if (command === "set-confirm-emoji") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawEmoji = args.join(" ").trim();
    if (!rawEmoji) {
      return message.reply("Usage: `!set-confirm-emoji <emoji ose :id:>`");
    }
    const formatted = normalizeCustomEmojiToken(rawEmoji, message.guild);
    let cfg = loadConfig();
    cfg.confirmEmoji = formatted;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`✅ Confirm emoji set to ${formatted}.`);
  }

  if (command === "set-unconfirm-emoji") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawEmoji = args.join(" ").trim();
    if (!rawEmoji) {
      return message.reply("Usage: `!set-unconfirm-emoji <emoji ose :id:>`");
    }
    const formatted = normalizeCustomEmojiToken(rawEmoji, message.guild);
    let cfg = loadConfig();
    cfg.unconfirmEmoji = formatted;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`✖️ Unconfirm emoji set to ${formatted}.`);
  }

  if (command === "set-waitlist-emoji") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawEmoji = args.join(" ").trim();
    if (!rawEmoji) {
      return message.reply("Usage: `!set-waitlist-emoji <emoji ose :id:>`");
    }
    const formatted = normalizeCustomEmojiToken(rawEmoji, message.guild);
    let cfg = loadConfig();
    cfg.waitlistEmoji = formatted;
    cfg.waitlistMessageId = "";
    cfg = saveConfig(cfg);
    cfg = await syncWaitlistChannel(message.guild, cfg, message.channel);
    return message.reply(`📋 Waitlist reaction emoji set to ${formatted}.`);
  }

  if (command === "waitlist-open") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.waitlistEnabled = true;
    cfg.waitlistOpen = true;
    cfg.waitlistMessageId = "";
    cfg = saveConfig(cfg);
    cfg = await syncWaitlistChannel(message.guild, cfg, message.channel);
    const wlCh = await resolveChannel(
      message.guild,
      cfg.waitlistChannelId,
      message.channel
    );
    return message.reply(`🟢 Waitlist opened in ${wlCh}.`);
  }

  if (command === "waitlist-close") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.waitlistOpen = false;
    cfg = saveConfig(cfg);
    cfg = await syncWaitlistChannel(message.guild, cfg, message.channel);
    return message.reply("🔴 Waitlist closed.");
  }

  if (command === "set-waitlist-role") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rid = extractId(args[0]);
    let cfg = loadConfig();
    if (!rid) {
      return message.reply("Usage: `!set-waitlist-role <@role ose ID>`");
    }
    cfg.waitlistRoleId = rid;
    cfg = saveConfig(cfg);
    return message.reply(`📋 Waitlist role set to <@&${rid}>.`);
  }

  if (command === "set-waitlist-channel") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const cid = extractId(args[0]);
    let cfg = loadConfig();
    if (!cid) {
      return message.reply("Usage: `!set-waitlist-channel <#channel ose ID>`");
    }
    cfg.waitlistChannelId = cid;
    cfg.waitlistMessageId = "";
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`📋 Waitlist channel set to <#${cid}>.`);
  }

  if (command === "set-slot-emoji") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotNum = parseInt(args[0], 10);
    const rawEmoji = args.slice(1).join(" ").trim();
    if (isNaN(slotNum) || slotNum < 1 || slotNum > 100 || !rawEmoji) {
      return message.reply("Usage: `!set-slot-emoji <slotNum> <:emoji:ID>`");
    }
    const formattedEmoji = normalizeCustomEmojiToken(rawEmoji, message.guild);
    let cfg = loadConfig();
    cfg.slotEmojis[String(slotNum)] = formattedEmoji;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(
      `✅ Slot **#${slotNum}** emoji set to ${formattedEmoji}.`
    );
  }

  if (command === "set-slot-emojis") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    if (!args.length) {
      return message.reply(
        "Usage: `!set-slot-emojis <:e1:ID> <:e2:ID> <:e3:ID> ...`"
      );
    }
    let cfg = loadConfig();
    args.forEach((tok, idx) => {
      const slotNum = cfg.startSlot + idx;
      cfg.slotEmojis[String(slotNum)] = normalizeCustomEmojiToken(
        tok,
        message.guild
      );
    });
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(
      `✅ Updated **${args.length}** custom slot emojis starting from slot **#${cfg.startSlot}**.`
    );
  }

  if (command === "clear-slot-emojis") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.slotEmojis = {};
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(
      "✅ Cleared custom slot emojis (back to default numbers)."
    );
  }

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

  if (command === "add-vip") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotArg = (args[0] || "").toLowerCase();
    const targetSlotNum =
      slotArg && slotArg !== "auto" ? parseInt(slotArg, 10) : null;
    const managerId = extractId(args[args.length - 1]) || message.author.id;
    const hasIdAtEnd = Boolean(extractId(args[args.length - 1]));
    const middleArgs = args.slice(1, hasIdAtEnd ? -1 : undefined);
    const teamTag = (middleArgs[middleArgs.length - 1] || "")
      .replace(/^\[|\]$/g, "")
      .trim();
    const teamName = middleArgs.slice(0, -1).join(" ").trim();

    if (
      !teamName ||
      !teamTag ||
      (slotArg && slotArg !== "auto" && isNaN(targetSlotNum))
    ) {
      return message.reply(
        "Usage: `!add-vip <slot|auto> <Team Name> <Team Tag> [@manager]`"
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

  if (command === "add-slot") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const slotArg = (args[0] || "").toLowerCase();
    const targetSlotNum =
      slotArg && slotArg !== "auto" ? parseInt(slotArg, 10) : null;
    const managerId = extractId(args[args.length - 1]) || message.author.id;
    const hasIdAtEnd = Boolean(extractId(args[args.length - 1]));
    const middleArgs = args.slice(1, hasIdAtEnd ? -1 : undefined);
    const teamTag = (middleArgs[middleArgs.length - 1] || "")
      .replace(/^\[|\]$/g, "")
      .trim();
    const teamName = middleArgs.slice(0, -1).join(" ").trim();

    if (
      !teamName ||
      !teamTag ||
      (slotArg && slotArg !== "auto" && isNaN(targetSlotNum))
    ) {
      return message.reply(
        "Usage: `!add-slot <slot|auto> <Team Name> <Team Tag> [@manager]`"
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
    if (targetSlot.userId) {
      await clearAllScrimRolesForUser(message.guild, cfg, targetSlot.userId);
    }
    targetSlot.team = "";
    targetSlot.tag = "";
    targetSlot.userId = "";
    targetSlot.confirmed = false;
    cfg = await promoteWaitlistIfNeeded(message.guild, cfg);
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`🗑️ Cleared slot **#${slotNum}**.`);
  }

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

  if (command === "reset-scores") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    for (const s of cfg.slots) {
      s.wwcd = 0;
      s.place = 0;
      s.kills = 0;
      s.total = 0;
    }
    cfg = saveConfig(cfg);
    return message.reply("🧹 Reset WWCD, Place, Kills, and Total points for all slots.");
  }

  if (command === "results") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }

    const matchNum = args[0] ? `Match ${args[0]}` : "Overall";
    const statusMsg = await message.reply(
      `📊 Reading screenshots & preparing results for **${matchNum}**...`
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
      .sort((a, b) => Number(b.total || 0) - Number(a.total || 0))
      .map((s, idx) => ({
        slot: idx + 1,
        team: s.tag
          ? `[${s.tag.replace(/^\[|\]$/g, "")}] ${s.team}`.trim()
          : s.team,
        wwcd: s.wwcd,
        place: s.place || 0,
        kills: s.kills,
        total: s.total,
      }));

    const resultsCh = await resolveChannel(
      message.guild,
      cfg.resultsChannelId,
      message.channel
    );

    const summaryText = buildResultsSummaryMessage(cfg, rowsData, matchNum);

    if (!CanvasLib) {
      await statusMsg.edit(
        "⚠️ `@napi-rs/canvas` is not installed. Posting text fallback instead."
      );
    } else if (!fs.existsSync(TEMPLATE_PATH)) {
      await statusMsg.edit(
        "⚠️ No template saved yet. Attach your table image and run `!set-template` first."
      );
    } else {
      try {
        const renderedPng = await generateResultsImage(cfg, rowsData);
        if (renderedPng) {
          const file = new AttachmentBuilder(renderedPng, {
            name: "overall-results.png",
          });
          await resultsCh.send({
            content: summaryText,
            files: [file],
          });
          return statusMsg.edit(`✅ Results image posted in ${resultsCh}.`);
        }
      } catch (err) {
        console.error("Error generating results image:", err);
        await statusMsg.edit(
          `⚠️ Image generation failed: \`${err.message}\`. Posting text fallback.`
        );
      }
    }

    const textBoard =
      rowsData.length > 0
        ? rowsData
            .map(
              (r) =>
                `${getSlotEmoji(r.slot, cfg, false, message.guild)} **${r.team}** | WWCD: ${r.wwcd} | Place: ${r.place} | Kills: ${r.kills} | Total: **${r.total}**`
            )
            .join("\n")
        : "No teams found in slots.";

    await resultsCh.send({
      content: `${summaryText}\n\n${textBoard}`.slice(0, 2000),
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
      .map(
        (s) =>
          `${getSlotEmoji(s.slot, cfg, s.isVip, message.guild)} ${formatSlotEntryText(s, cfg, message.guild)}`
      )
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
    await announceRegistrationState(message.guild, cfg, true, message.channel);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return;
  }

  if (command === "close") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.enabled = false;
    cfg = saveConfig(cfg);
    await announceRegistrationState(message.guild, cfg, false, message.channel);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return;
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
    if (!targetId) {
      return message.reply("Provide valid user ID/mention.");
    }
    await clearAllScrimRolesForUser(message.guild, cfg, targetId);
    return message.reply(
      `✅ Removed scrim roles from <@${targetId}> (\`${targetId}\`).`
    );
  }

  if (command === "ping") {
    return message.reply(`Pong! Latency is **${client.ws.ping}ms**.`);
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
