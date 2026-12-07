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
  return (
    emojiIdOrName === DEFAULT_ACCEPT_REACTION ||
    emojiIdOrName === "✔️" ||
    emojiIdOrName === "✔"
  );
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
      extra.deadlineUnix ? `<t:${extra.deadlineUnix}:R>` : "" ); }  async function resolveChannel(guild, channelId, fallbackChannel = null) { if (channelId) { const ch = guild.channels.cache.get(channelId) \vert{}\vert{} (await guild.channels.fetch(channelId).catch(() => null)); if (ch) return ch; } return fallbackChannel; }  async function setRoleStateForUser(guild, userId, roleId, shouldHave) { if (!guild \vert{}\vert{} !userId \vert{}\vert{} !roleId) return false; const role = guild.roles.cache.get(roleId) \vert{}\vert{} (await guild.roles.fetch(roleId).catch(() => null));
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
    ? `[${s.tag.replace(/^[|]$/g, "")}] ${s.team}`.trim()
    : s.team;
  const badge = cfg?.confirmEmoji
    ? normalizeCustomEmojiToken(cfg.confirmEmoji, guild)
    : "✅";
  const displayTeam = s.confirmed ? toConfirmedStyle(rawLabel, badge) : rawLabel;
  const vipTag = s.isVip ? " [VIP]" : "";
  const userPart = s.userId ? `<@${s.userId}>` : ""; return `${displayTeam}${vipTag}${userPart}`.trim();
}

function formatWaitlistLines(cfg) {
  const lines = [`__**${cfg.title} — WAITLIST**__`, ""];
  if (cfg.waitlist.length === 0) {
    lines.push("-");
  } else {
    cfg.waitlist.forEach((w, i) => {
      const rawLabel = w.tag
        ? `[${w.tag.replace(/^[|]$/g, "")}] ${w.team}`.trim()
        : w.team;
      const userPart = w.userId ? `<@${w.userId}>` : ""; lines.push(`${i + 1}. ${rawLabel}${userPart}`.trim());
    });
  }
  return lines.join("\n").slice(0, 2000);
}

function buildSlotsPlainMessage(cfg, guild = null) {
  const lines = [`__**${cfg.title}${cfg.maxSlots} SLOT**__`, ""];

  for (const s of cfg.slots) {
    const emoji = getSlotEmoji(s.slot, cfg, s.isVip, guild);
    if (s.team || s.userId) {
      lines.push(`${emoji} ${formatSlotEntryText(s, cfg, guild)}`); } else if (s.isVip) { lines.push(`${emoji} - [VIP]`);
    } else {
      lines.push(`${emoji} -`); } }  if (cfg.waitlistEnabled && !cfg.waitlistChannelId) { lines.push(""); lines.push("__**WAITLIST**__"); if (cfg.waitlist.length === 0) { lines.push("-"); } else { cfg.waitlist.forEach((w, i) => { const rawLabel = w.tag ? `[${w.tag.replace(/^[|]$/g, "")}] ${w.team}`.trim()
          : w.team;
        const userPart = w.userId ? `<@${w.userId}>` : ""; lines.push(`${i + 1}. ${rawLabel}${userPart}`.trim());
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
  const content = (
    `${intro ? `${intro}\n\n` : ""}${formatWaitlistLines(cfg)}\n\n` +
    (cfg.waitlistOpen
      ? `React with ${badge} to join or leave the waitlist.`
      : `🔴 Waitlist is currently closed.`)
  ).slice(0, 2000);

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
          `6️⃣ **Accept Mode:** \`Staff Reaction (${cfg.acceptEmoji || DEFAULT_ACCEPT_REACTION})\`\n` +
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
        `1️⃣ **General** — Scrim ID, Name, Lobby Size (\`${cfg.maxSlots}\`), VIP (\`${cfg.vipSize}\`)\n` +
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
  const teamTag = lines[2].replace(/^[|]$/g, "").trim();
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
      teamName: lines[1].replace(/^[|]$/g, "").trim(),
      logo: lines.slice(2).join(" ").trim(),
    };
  }

  if (lines.length === 2) {
    const singleRest = lines[1].trim();
    const parts = singleRest.split(/\s+/);
    if (parts.length >= 2 && /^https?:\/\//i.test(parts[parts.length - 1])) {
      const logo = parts.pop();
      const teamName = parts.join(" ").replace(/^[|]$/g, "").trim();
      return { mode: "set", teamName, logo };
    }
    return {
      mode: "get",
      teamName: singleRest.replace(/^[|]$/g, "").trim(),
    };
  }

  const afterCmd = lines[0].slice("%logo".length).trim();
  if (!afterCmd) return null;
  return {
    mode: "get",
    teamName: afterCmd.replace(/^[|]$/g, "").trim(),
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
      .replace(/^[|]$/g, "")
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

  // 1) Staff reaction to accept a %register message (silent — only role + slot + reaction)
  if (
    msg.content &&
    msg.content.trimStart().toLowerCase().startsWith("%register") &&
    isAcceptReactionEmoji(emoji, cfg)
  ) {
    const staffMember = await msg.guild.
