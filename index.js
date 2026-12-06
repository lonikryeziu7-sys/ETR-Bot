require("dotenv").config();
const fs = require("fs");
const path = require("path");
const http = require("http");
const Tesseract = require("tesseract.js");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const {
  Client,
  GatewayIntentBits,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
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
const TEMPLATE_PATH = path.join(__dirname, "template.png");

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
  const maxSlots =
    Number.isInteger(raw.maxSlots) && raw.maxSlots >= 1 && raw.maxSlots <= 100
      ? raw.maxSlots
      : 24;

  let slots = Array.isArray(raw.slots) ? raw.slots.slice(0, maxSlots) : [];
  if (slots.length < maxSlots) {
    for (let i = slots.length + 1; i <= maxSlots; i++) {
      slots.push({
        slot: i,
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
    slot: idx + 1,
    team: typeof s?.team === "string" ? s.team : "",
    tag: typeof s?.tag === "string" ? s.tag : "",
    userId: typeof s?.userId === "string" ? s.userId : "",
    confirmed: Boolean(s?.confirmed),
    wwcd: Number.isFinite(Number(s?.wwcd)) ? Number(s.wwcd) : 0,
    place: Number.isFinite(Number(s?.place)) ? Number(s.place) : 0,
    kills: Number.isFinite(Number(s?.kills)) ? Number(s.kills) : 0,
    total: Number.isFinite(Number(s?.total)) ? Number(s.total) : 0,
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

  const logos =
    raw.logos && typeof raw.logos === "object" && !Array.isArray(raw.logos)
      ? raw.logos
      : {};

  const resultsByMatch =
    raw.resultsByMatch &&
    typeof raw.resultsByMatch === "object" &&
    !Array.isArray(raw.resultsByMatch)
      ? raw.resultsByMatch
      : {};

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
    logoChannelId:
      typeof raw.logoChannelId === "string" ? raw.logoChannelId.trim() : "",
    resultsChannelId:
      typeof raw.resultsChannelId === "string" ? raw.resultsChannelId.trim() : "",
    slotsMessageId:
      typeof raw.slotsMessageId === "string" ? raw.slotsMessageId.trim() : "",
    openMsg: typeof raw.openMsg === "string" ? raw.openMsg : "",
    closeMsg: typeof raw.closeMsg === "string" ? raw.closeMsg : "",
    confirmOpenMsg:
      typeof raw.confirmOpenMsg === "string" ? raw.confirmOpenMsg : "",
    confirmCloseMsg:
      typeof raw.confirmCloseMsg === "string" ? raw.confirmCloseMsg : "",
    confirmActive: Boolean(raw.confirmActive),
    confirmDeadline:
      typeof raw.confirmDeadline === "number" ? raw.confirmDeadline : 0,
    confirmMinutes:
      typeof raw.confirmMinutes === "number" && raw.confirmMinutes > 0
        ? raw.confirmMinutes
        : 15,
    slots,
    waitlist,
    logos,
    resultsByMatch,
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
      logoChannelId: "",
      resultsChannelId: "",
      slotsMessageId: "",
      openMsg: "",
      closeMsg: "",
      confirmOpenMsg: "",
      confirmCloseMsg: "",
      confirmActive: false,
      confirmDeadline: 0,
      confirmMinutes: 15,
      slots: buildEmptySlots(24),
      waitlist: [],
      logos: {},
      resultsByMatch: {},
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

// Parses %logo [teamName] [logo]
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

// Coordinates for 2-column overall results template (slots 1..10 left, 11..20 right)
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
  if (!fs.existsSync(TEMPLATE_PATH)) {
    return null;
  }

  const image = await loadImage(TEMPLATE_PATH);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");

  ctx.drawImage(image, 0, 0, image.width, image.height);

  const dateStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: cfg.timezone || "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());

  ctx.save();
  ctx.fillStyle = "#111111";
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

    ctx.fillStyle = "#141414";
    ctx.textAlign = "left";
    const cleanTeam = String(item.team)
      .replace(/^\[[^\]]+\]\s*/, "")
      .toUpperCase();
    ctx.fillText(cleanTeam, coords.teamX, coords.y);

    if (Number(item.wwcd) > 0) {
      ctx.textAlign = "center";
      ctx.fillText("🍳", coords.wwcdX, coords.y);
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
    const tagClean = (s.tag || "").replace(/^\[|\]$/g, "").trim().toLowerCase();
    const teamClean = (s.team || "").trim().toLowerCase();

    const matchedLine = rawLines.find(
      (line) =>
        (tagClean && tagClean.length >= 2 && line.toLowerCase().includes(tagClean)) ||
        (teamClean && teamClean.length >= 2 && line.toLowerCase().includes(teamClean))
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

  const ranked = cfg.slots
    .filter((s) => s.team || s.tag)
    .sort((a, b) => b.total - a.total || b.kills - a.kills)
    .slice(0, 20);

  return ranked.map((entry, idx) => ({
    slot: idx + 1,
    team: entry.team,
    wwcd: entry.wwcd,
    place: idx + 1,
    kills: entry.kills,
    total: entry.total,
  }));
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

  // %logo command (get or set team logo)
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

    const targetChannel = await resolveChannel(
      message.guild,
      cfg.staffChannelId,
      message.channel
    );

    const encodedTag = encodeURIComponent(parsed.teamTag);
    const encodedTeam = encodeURIComponent(parsed.teamName);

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

    const labelType = slotsFull ? "WAITLIST REGISTRATION" : "NEW REGISTRATION";
    await targetChannel.send({
      content:
        `📋 **${labelType} — ${cfg.title}**\n` +
        `• **Team Name:** ${parsed.teamName}\n` +
        `• **Team Tag:** [${parsed.teamTag}]\n` +
        `• **Manager:** <@${parsed.managerId}> (\`${parsed.managerId}\`)`,
      components: [decisionRow],
    });

    return message.reply(
      `✅ Registration received for **[${parsed.teamTag}] ${parsed.teamName}** (Manager: <@${parsed.managerId}>). Waiting for staff approval.`
    );
  }

  if (!message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  // !set-score <slot 1-20> <wwcd> <kills> <total>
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
        "Usage: `!set-score <slot 1-20> <wwcd> <kills> <total>` (e.g. `!set-score 1 1 12 22`)"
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

  // !results [match] with optional attached screenshot(s)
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

    if (imageAttachments.size > 0) {
      let combinedOcr = "";
      for (const att of imageAttachments.values()) {
        const res = await Tesseract.recognize(att.url, "eng").catch(() => null);
        if (res?.data?.text) {
          combinedOcr += `\n${res.data.text}`;
        }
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
                `${getSlotEmoji(r.slot)} **${r.team}** | WWCD: ${r.wwcd} | Place: ${r.place} | Kills: ${r.kills} | Total: **${r.total}**`
            )
            .join("\n")
        : "No teams found in slots.";

    await resultsCh.send({
      content: `__**${cfg.title} — ${matchNum.toUpperCase()} RESULTS**__\n\n${textBoard}\n\n*(Add \`template.png\` in the bot folder to render directly onto your designer's table)*`.slice(
        0,
        2000
      ),
    });

    return statusMsg.edit(`✅ Results posted in ${resultsCh}.`);
  }

  // !miss-[match] (e.g. !miss-2)
  const missMatch = /^miss-(\d+)$/.exec(command);
  if (missMatch) {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to check missing teams."
      );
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
      .map((s) => `${getSlotEmoji(s.slot)} ${formatSlotEntryText(s)}`)
      .join("\n");
    return message.reply(
      `⚠️ **Match #${matchNum} — Unconfirmed / Missing (${unconfirmed.length}):**\n${listText}`
    );
  }

  // !open-@role or !close-@role
  const openRoleMatch = /^open-(.+)$/.exec(command);
  const closeRoleMatch = /^close-(.+)$/.exec(command);

  if (openRoleMatch || closeRoleMatch) {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission for this command."
      );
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

    if (!role) {
      return message.reply(`❌ Role \`${rawRoleArg}\` not found.`);
    }

    const isOpenRole = Boolean(openRoleMatch);
    await message.channel.permissionOverwrites.edit(role, {
      SendMessages: isOpenRole ? true : false,
    });

    return message.reply(
      isOpenRole
        ? `🔓 Channel unlocked for role ${role}.`
        : `🔒 Channel locked for role ${role}.`
    );
  }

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

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("open_ticket")
        .setLabel("Open Ticket")
        .setStyle(ButtonStyle.Primary)
    );

    return message.channel.send({
      content:
        "🎫 **Support / Tickets**\nClick below to open a private ticket with staff.",
      components: [row],
    });
  }

  // !init -> command-only server/scrim config status
  if (command === "init") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to initialize/view config."
      );
    }

    let cfg = loadConfig();
    if (!cfg.staffChannelId) {
      cfg.staffChannelId = message.channel.id;
      cfg = saveConfig(cfg);
    }

    return message.reply(
      `✅ **ETR-Bot Initialized**\n` +
        `• **Title:** ${cfg.title}\n` +
        `• **Slots:** ${cfg.acceptedCount}/${cfg.maxSlots}\n` +
        `• **Registrations:** ${cfg.enabled ? "OPEN" : "CLOSED"}\n` +
        `• **Waitlist:** ${cfg.waitlistEnabled ? `ON (${cfg.waitlist.length})` : "OFF"}\n` +
        `• **Schedule:** ${formatScheduleLabel(cfg)}\n` +
        `• **Role ID:** ${cfg.roleId || "Not set"}\n` +
        `• **Staff Channel:** ${cfg.staffChannelId ? `<#${cfg.staffChannelId}>` : "Not set"}\n` +
        `• **Slots Channel:** ${cfg.slotsChannelId ? `<#${cfg.slotsChannelId}>` : "Current"}\n` +
        `• **Logo Channel:** ${cfg.logoChannelId ? `<#${cfg.logoChannelId}>` : "Not set"}\n` +
        `• **Results Channel:** ${cfg.resultsChannelId ? `<#${cfg.resultsChannelId}>` : "Current"}`
    );
  }

  if (command === "set-title") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const newTitle = args.join(" ").trim();
    if (!newTitle) {
      return message.reply("Usage: `!set-title Scrim 24 SLOT`");
    }
    let cfg = loadConfig();
    cfg.title = newTitle;
    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`✅ Scrim title set to **${cfg.title}**.`);
  }

  if (command === "set-slots") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const count = parseInt(args[0], 10);
    if (isNaN(count) || count < 1 || count > 100) {
      return message.reply("Usage: `!set-slots <1-100>` (e.g. `!set-slots 24`)");
    }
    let cfg = loadConfig();
    const oldMax = cfg.maxSlots;
    cfg.maxSlots = count;
    if (count > oldMax) {
      for (let i = oldMax + 1; i <= count; i++) {
        cfg.slots.push({
          slot: i,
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
    } else if (count < oldMax) {
      cfg.slots = cfg.slots.slice(0, count);
    }
    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`✅ Max slots set to **${cfg.maxSlots}**.`);
  }

  if (command === "set-role") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const roleId = extractId(args[0]);
    if (!roleId) {
      return message.reply("Usage: `!set-role <@role or RoleID>`");
    }
    let cfg = loadConfig();
    cfg.roleId = roleId;
    cfg = saveConfig(cfg);
    return message.reply(`✅ Scrim role set to <@&${roleId}> (\`${roleId}\`).`);
  }

  if (command === "set-staff-ch") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const chId = extractId(args[0]) || message.channel.id;
    let cfg = loadConfig();
    cfg.staffChannelId = chId;
    cfg = saveConfig(cfg);
    return message.reply(`✅ Staff channel set to <#${chId}>.`);
  }

  if (command === "set-slots-ch") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const chId = extractId(args[0]) || message.channel.id;
    let cfg = loadConfig();
    cfg.slotsChannelId = chId;
    cfg.slotsMessageId = "";
    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`✅ Slots list channel set to <#${chId}>.`);
  }

  if (command === "set-logo-ch") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const chId = extractId(args[0]) || message.channel.id;
    let cfg = loadConfig();
    cfg.logoChannelId = chId;
    cfg = saveConfig(cfg);
    return message.reply(`✅ Team logo channel set to <#${chId}>.`);
  }

  if (command === "set-results-ch") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const chId = extractId(args[0]) || message.channel.id;
    let cfg = loadConfig();
    cfg.resultsChannelId = chId;
    cfg = saveConfig(cfg);
    return message.reply(`✅ Results channel set to <#${chId}>.`);
  }

  if (command === "set-open-msg") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawText = message.content
      .slice(
        message.content.toLowerCase().indexOf("!set-open-msg") +
          "!set-open-msg".length
      )
      .trim();
    if (!rawText) {
      return message.reply("Usage: `!set-open-msg <your custom open message>`");
    }
    let cfg = loadConfig();
    cfg.openMsg = rawText;
    cfg = saveConfig(cfg);
    return message.reply("✅ Custom registration OPEN message saved.");
  }

  if (command === "set-close-msg") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawText = message.content
      .slice(
        message.content.toLowerCase().indexOf("!set-close-msg") +
          "!set-close-msg".length
      )
      .trim();
    if (!rawText) {
      return message.reply("Usage: `!set-close-msg <your custom close message>`");
    }
    let cfg = loadConfig();
    cfg.closeMsg = rawText;
    cfg = saveConfig(cfg);
    return message.reply("✅ Custom registration CLOSE message saved.");
  }

  if (command === "set-confirm-open-msg") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawText = message.content
      .slice(
        message.content.toLowerCase().indexOf("!set-confirm-open-msg") +
          "!set-confirm-open-msg".length
      )
      .trim();
    if (!rawText) {
      return message.reply(
        "Usage: `!set-confirm-open-msg <your custom confirmation open message>`"
      );
    }
    let cfg = loadConfig();
    cfg.confirmOpenMsg = rawText;
    cfg = saveConfig(cfg);
    return message.reply("✅ Custom confirmation OPEN message saved.");
  }

  if (command === "set-confirm-close-msg") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const rawText = message.content
      .slice(
        message.content.toLowerCase().indexOf("!set-confirm-close-msg") +
          "!set-confirm-close-msg".length
      )
      .trim();
    if (!rawText) {
      return message.reply(
        "Usage: `!set-confirm-close-msg <your custom confirmation close message>`"
      );
    }
    let cfg = loadConfig();
    cfg.confirmCloseMsg = rawText;
    cfg = saveConfig(cfg);
    return message.reply("✅ Custom confirmation CLOSE message saved.");
  }

  if (command === "set-schedule") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    if (!args[0] || args[0].toLowerCase() === "off") {
      cfg.openTime = "";
      cfg.closeTime = "";
      cfg = saveConfig(cfg);
      return message.reply(
        "✅ Scheduled registration window cleared (Manual mode)."
      );
    }
    const openVal = args[0].trim();
    const closeVal = args[1] ? args[1].trim() : "";
    const tzVal = args[2] ? args[2].trim() : cfg.timezone || "Europe/Berlin";

    if (!isValidTimeHHMM(openVal) || (closeVal && !isValidTimeHHMM(closeVal))) {
      return message.reply(
        "Usage: `!set-schedule <HH:MM> <HH:MM> [Timezone]` (e.g. `!set-schedule 18:00 20:00 Europe/Berlin`) or `!set-schedule off`."
      );
    }
    if (!isValidTimeZone(tzVal)) {
      return message.reply(`❌ Invalid timezone: \`${tzVal}\`.`);
    }

    cfg.openTime = openVal;
    cfg.closeTime = closeVal;
    cfg.timezone = tzVal;
    cfg = saveConfig(cfg);
    await runScheduledCheck();
    cfg = loadConfig();
    cfg = await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(`✅ Schedule set to **${formatScheduleLabel(cfg)}**.`);
  }

  if (command === "waitlist") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const mode = (args[0] || "").toLowerCase();
    let cfg = loadConfig();
    if (mode === "on" || mode === "enable") {
      cfg.waitlistEnabled = true;
    } else if (mode === "off" || mode === "disable") {
      cfg.waitlistEnabled = false;
    } else {
      cfg.waitlistEnabled = !cfg.waitlistEnabled;
    }
    cfg = saveConfig(cfg);
    cfg = await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply(
      `✅ Waitlist is now **${cfg.waitlistEnabled ? "ENABLED" : "DISABLED"}**.`
    );
  }

  if (command === "reset-slots") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    let cfg = loadConfig();
    cfg.slots = buildEmptySlots(cfg.maxSlots);
    cfg.waitlist = [];
    cfg.acceptedCount = 0;
    cfg.confirmActive = false;
    cfg.confirmDeadline = 0;
    cfg = saveConfig(cfg);
    await syncSlotsBoard(message.guild, cfg, message.channel);
    return message.reply("✅ All slots and waitlist cleared.");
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

  if (command === "notify") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("You need `Manage Server` permission.");
    }
    const cfg = loadConfig();
    const customMsg =
      args.join(" ").trim() ||
      `📢 **${cfg.title}** — Registrations are **${
        cfg.enabled ? "OPEN" : "CLOSED"
      }** | Slots: **${cfg.acceptedCount}/${cfg.maxSlots}** | Schedule: **${formatScheduleLabel(
        cfg
      )}**`;
    const targetCh = await resolveChannel(
      message.guild,
      cfg.slotsChannelId || cfg.staffChannelId,
      message.channel
    );
    await targetCh.send({ content: customMsg });
    return message.reply(`✅ Notification sent to ${targetCh}.`);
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

  if (command === "confirm-slots" || command === "confirm-open") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to start slot confirmation."
      );
    }

    const minsArg = args[0] ? parseInt(args[0], 10) : 15;
    await startConfirmationPhase(message.guild, message.channel, minsArg);
    await message.delete().catch(() => {});
  }

  if (command === "confirm-close") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to close slot confirmation."
      );
    }

    await closeConfirmationPhase(message.guild, message.channel, true);
    await message.delete().catch(() => {});
  }

  if (command === "remove-role") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply(
        "You need `Manage Server` permission to remove scrim roles."
      );
    }

    const cfg = loadConfig();
    const targetId = extractId(args[0]);

    if (!targetId) {
      return message.reply(
        "Provide a valid user mention or ID, e.g. `!remove-role 123456789012345678`."
      );
    }

    if (!cfg.roleId) {
      return message.reply(
        "No scrim role is configured. Use `!set-role <@role or RoleID>` first."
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
        return interaction.update({
          content: `${interaction.message.content}\n❌ **Denied** by ${interaction.user}`,
          components: [],
        });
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
        await interaction.update({
          content: `${interaction.message.content}\n📋 **Added to Waitlist #${wlPos}** by ${interaction.user}`,
          components: [],
        });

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
            content: `Role with ID \`${cfg.roleId}\` was not found in this server. Use \`!set-role <@role or RoleID>\`.`,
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
      await interaction.update({
        content: `${interaction.message.content}\n✅ **Accepted** by ${interaction.user} — Slot **${slotEmoji} (#${freeSlot.slot})** (${roleStatus}) — **${cfg.acceptedCount}/${cfg.maxSlots}**`,
        components: [],
      });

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
