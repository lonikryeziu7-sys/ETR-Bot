require("dotenv").config();
const http = require("http");
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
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

client.once("ready", () => {
  console.log(`Boti u ndez me sukses si ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  // Komanda !ping
  if (command === "ping") {
    return message.reply(`Pong! Vonesa është **${client.ws.ping}ms**.`);
  }

  // Komanda !say <teksti>
  if (command === "say") {
    const text = args.join(" ");
    if (!text) return message.reply("Shkruaj tekstin pas komandës, p.sh. `!say Përshëndetje!`");

    const embed = new EmbedBuilder()
      .setDescription(text)
      .setColor(0x2b2d31)
      .setFooter({ text: `Dërguar nga ${message.author.tag}` });

    await message.delete().catch(() => {});
    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !clear <numri 1-100>
  if (command === "clear") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      return message.reply("Nuk ke leje (`Manage Messages`) për të fshirë mesazhe.");
    }

    const amount = parseInt(args[0], 10);
    if (isNaN(amount) || amount < 1 || amount > 100) {
      return message.reply("Vendos një numër nga **1** deri në **100**, p.sh. `!clear 10`.");
    }

    const deleted = await message.channel.bulkDelete(amount, true);
    const reply = await message.channel.send(`U fshinë **${deleted.size}** mesazhe.`);
    setTimeout(() => reply.delete().catch(() => {}), 4000);
  }

  // Komanda !kick @përdoruesi [arsyeja]
  if (command === "kick") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      return message.reply("Nuk ke leje (`Kick Members`) për këtë komandë.");
    }

    const target = message.mentions.members.first();
    if (!target) return message.reply("Përmend një anëtar, p.sh. `!kick @user spam`.");
    if (!target.kickable) return message.reply("Nuk mund ta nxjerr këtë anëtar (kontrollo rolet).");

    const reason = args.slice(1).join(" ") || "Nuk u dha arsye";
    await target.kick(reason);

    const embed = new EmbedBuilder()
      .setTitle("Anëtar i nxjerrë (Kick)")
      .addFields(
        { name: "Përdoruesi", value: target.user.tag, inline: true },
        { name: "Moderatori", value: message.author.tag, inline: true },
        { name: "Arsyeja", value: reason }
      )
      .setColor(0xf59e0b);

    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !ban @përdoruesi [arsyeja]
  if (command === "ban") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      return message.reply("Nuk ke leje (`Ban Members`) për këtë komandë.");
    }

    const target = message.mentions.members.first();
    if (!target) return message.reply("Përmend një anëtar, p.sh. `!ban @user rregullat`.");
    if (!target.bannable) return message.reply("Nuk mund t'i bëj ban këtij anëtari (kontrollo rolet).");

    const reason = args.slice(1).join(" ") || "Nuk u dha arsye";
    await target.ban({ reason });

    const embed = new EmbedBuilder()
      .setTitle("Anëtar i bllokuar (Ban)")
      .addFields(
        { name: "Përdoruesi", value: target.user.tag, inline: true },
        { name: "Moderatori", value: message.author.tag, inline: true },
        { name: "Arsyeja", value: reason }
      )
      .setColor(0xef4444);

    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !ticket-panel -> krijon panelin me buton për hapjen e ticket-it
  if (command === "ticket-panel") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return message.reply("Nuk ke leje (`Manage Channels`) për të vendosur panelin e ticket-eve.");
    }

    const embed = new EmbedBuilder()
      .setTitle("Qendra e Ndihmës / Tickets")
      .setDescription("Kliko butonin më poshtë për të hapur një ticket privat me stafin.")
      .setColor(0x5865f2);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("open_ticket")
        .setLabel("Hap Ticket")
        .setStyle(ButtonStyle.Primary)
    );

    return message.channel.send({ embeds: [embed], components: [row] });
  }
});

// Menaxhimi i klikimeve te butonat (Hapje & Mbyllje Ticket)
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton() || !interaction.guild) return;

  if (interaction.customId === "open_ticket") {
    const channelName = `ticket-${interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const existing = interaction.guild.channels.cache.find((c) => c.name === channelName);

    if (existing) {
      return interaction.reply({
        content: `Ke tashmë një ticket të hapur: ${existing}`,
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
        .setLabel("Mbyll Ticket")
        .setStyle(ButtonStyle.Danger)
    );

    await ticketChannel.send({
      content: `Përshëndetje ${interaction.user}, stafi do të përgjigjet së shpejti.`,
      components: [closeRow],
    });

    return interaction.reply({
      content: `Ticket-i u hap: ${ticketChannel}`,
      ephemeral: true,
    });
  }

  if (interaction.customId === "close_ticket") {
    await interaction.reply("Duke mbyllur ticket-in...");
    setTimeout(() => {
      interaction.channel.delete().catch(() => {});
    }, 1500);
  }
});

// Server i thjeshtë HTTP që Render ta mbajë Web Service aktiv
http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ETR-Bot është aktiv!");
  })
  .listen(process.env.PORT || 3000, () => {
    console.log(`HTTP server duke dëgjuar në portën ${process.env.PORT || 3000}`);
    
  });

client.login(process.env.DISCORD_TOKEN);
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

// Ngarkon ose krijon konfigurimin e scrim-it
function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    const defaultConfig = {
      enabled: true,
      title: "Scrims",
      maxSlots: 16,
      acceptedCount: 0,
      roleId: "",
      staffChannelId: "",
    };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2));
    return defaultConfig;
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function buildConfigEmbed(cfg) {
  const roleText = cfg.roleId ? `<@&${cfg.roleId}> (\`${cfg.roleId}\`)` : "Nuk është vendosur";
  const channelText = cfg.staffChannelId
    ? `<#${cfg.staffChannelId}> (\`${cfg.staffChannelId}\`)`
    : "Kanali aktual ku dërgohet aplikimi";

  return new EmbedBuilder()
    .setTitle("⚙️ Paneli i Konfigurimit — Scrims")
    .setDescription(
      "Përdor butonat më poshtë për të konfiguruar scrim-in, rolin që jepet pas pranimit dhe numrin e vendeve."
    )
    .addFields(
      { name: "Titulli i Scrim-it", value: `**${cfg.title}**`, inline: true },
      {
        name: "Vendet (Slots)",
        value: `**${cfg.acceptedCount} / ${cfg.maxSlots}**`,
        inline: true,
      },
      { name: "Statusi", value: cfg.enabled ? "🟢 Hapur" : "🔴 Mbyllur", inline: true },
      { name: "Roli pas Pranimit", value: roleText, inline: false },
      { name: "Kanali i Aplikimeve (Staf)", value: channelText, inline: false }
    )
    .setColor(0x5865f2);
}

function buildConfigRows(cfg) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("scrim_cfg_modal")
      .setLabel("Konfiguro Scrim & Rolin")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("scrim_toggle")
      .setLabel(cfg.enabled ? "Mbylle Scrim-in" : "Hape Scrim-in")
      .setStyle(cfg.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("scrim_reset_slots")
      .setLabel("Reseto Slots (0)")
      .setStyle(ButtonStyle.Secondary)
  );

  return [row1];
}

function buildApplyPanelEmbed(cfg) {
  const roleText = cfg.roleId ? `<@&${cfg.roleId}>` : "Caktohet nga stafi";
  return new EmbedBuilder()
    .setTitle(`🏆 ${cfg.title} — Aplikime`)
    .setDescription(
      "Kliko **Apliko për Scrim** dhe plotëso të dhënat e ekipit ose lojtarit.\nPasi të pranohesh nga stafi, roli jepet automatikisht."
    )
    .addFields(
      { name: "Vendet e lira", value: `**${cfg.acceptedCount} / ${cfg.maxSlots}**`, inline: true },
      { name: "Roli që jepet", value: roleText, inline: true },
      { name: "Gjendja", value: cfg.enabled ? "✅ Hapur" : "⛔ Mbyllur", inline: true }
    )
    .setColor(cfg.enabled ? 0x10b981 : 0xef4444);
}

client.once("ready", () => {
  loadConfig();
  console.log(`Boti u ndez me sukses si ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  // Komanda !ping
  if (command === "ping") {
    return message.reply(`Pong! Vonesa është **${client.ws.ping}ms**.`);
  }

  // Komanda !say <teksti>
  if (command === "say") {
    const text = args.join(" ");
    if (!text) return message.reply("Shkruaj tekstin pas komandës, p.sh. `!say Përshëndetje!`");

    const embed = new EmbedBuilder()
      .setDescription(text)
      .setColor(0x2b2d31)
      .setFooter({ text: `Dërguar nga ${message.author.tag}` });

    await message.delete().catch(() => {});
    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !clear <numri 1-100>
  if (command === "clear") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      return message.reply("Nuk ke leje (`Manage Messages`) për të fshirë mesazhe.");
    }

    const amount = parseInt(args[0], 10);
    if (isNaN(amount) || amount < 1 || amount > 100) {
      return message.reply("Vendos një numër nga **1** deri në **100**, p.sh. `!clear 10`.");
    }

    const deleted = await message.channel.bulkDelete(amount, true);
    const reply = await message.channel.send(`U fshinë **${deleted.size}** mesazhe.`);
    setTimeout(() => reply.delete().catch(() => {}), 4000);
  }

  // Komanda !kick @përdoruesi [arsyeja]
  if (command === "kick") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      return message.reply("Nuk ke leje (`Kick Members`) për këtë komandë.");
    }

    const target = message.mentions.members.first();
    if (!target) return message.reply("Përmend një anëtar, p.sh. `!kick @user spam`.");
    if (!target.kickable) return message.reply("Nuk mund ta nxjerr këtë anëtar (kontrollo rolet).");

    const reason = args.slice(1).join(" ") || "Nuk u dha arsye";
    await target.kick(reason);

    const embed = new EmbedBuilder()
      .setTitle("Anëtar i nxjerrë (Kick)")
      .addFields(
        { name: "Përdoruesi", value: target.user.tag, inline: true },
        { name: "Moderatori", value: message.author.tag, inline: true },
        { name: "Arsyeja", value: reason }
      )
      .setColor(0xf59e0b);

    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !ban @përdoruesi [arsyeja]
  if (command === "ban") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      return message.reply("Nuk ke leje (`Ban Members`) për këtë komandë.");
    }

    const target = message.mentions.members.first();
    if (!target) return message.reply("Përmend një anëtar, p.sh. `!ban @user rregullat`.");
    if (!target.bannable) return message.reply("Nuk mund t'i bëj ban këtij anëtari (kontrollo rolet).");

    const reason = args.slice(1).join(" ") || "Nuk u dha arsye";
    await target.ban({ reason });

    const embed = new EmbedBuilder()
      .setTitle("Anëtar i bllokuar (Ban)")
      .addFields(
        { name: "Përdoruesi", value: target.user.tag, inline: true },
        { name: "Moderatori", value: message.author.tag, inline: true },
        { name: "Arsyeja", value: reason }
      )
      .setColor(0xef4444);

    return message.channel.send({ embeds: [embed] });
  }

  // Komanda !ticket-panel
  if (command === "ticket-panel") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return message.reply("Nuk ke leje (`Manage Channels`) për të vendosur panelin e ticket-eve.");
    }

    const embed = new EmbedBuilder()
      .setTitle("Qendra e Ndihmës / Tickets")
      .setDescription("Kliko butonin më poshtë për të hapur një ticket privat me stafin.")
      .setColor(0x5865f2);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("open_ticket")
        .setLabel("Hap Ticket")
        .setStyle(ButtonStyle.Primary)
    );

    return message.channel.send({ embeds: [embed], components: [row] });
  }

  // Komanda !scrim-setup -> Paneli ku konfiguron rolin, slots dhe kanalin e stafit
  if (command === "scrim-setup") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("Nuk ke leje (`Manage Server`) për të konfiguruar scrim-in.");
    }

    const cfg = loadConfig();
    return message.channel.send({
      embeds: [buildConfigEmbed(cfg)],
      components: buildConfigRows(cfg),
    });
  }

  // Komanda !scrim-panel -> Paneli publik ku aplikojnë lojtarët/skuadrat
  if (command === "scrim-panel") {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
      return message.reply("Nuk ke leje (`Manage Server`) për të dërguar panelin e aplikimeve.");
    }

    const cfg = loadConfig();
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("scrim_apply_modal")
        .setLabel("Apliko për Scrim")
        .setStyle(ButtonStyle.Success)
        .setDisabled(!cfg.enabled || cfg.acceptedCount >= cfg.maxSlots)
    );

    return message.channel.send({
      embeds: [buildApplyPanelEmbed(cfg)],
      components: [row],
    });
  }
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.guild) return;

  // --- BUTONAT ---
  if (interaction.isButton()) {
    // 1) Tickets
    if (interaction.customId === "open_ticket") {
      const channelName = `ticket-${interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
      const existing = interaction.guild.channels.cache.find((c) => c.name === channelName);

      if (existing) {
        return interaction.reply({
          content: `Ke tashmë një ticket të hapur: ${existing}`,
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
          .setLabel("Mbyll Ticket")
          .setStyle(ButtonStyle.Danger)
      );

      await ticketChannel.send({
        content: `Përshëndetje ${interaction.user}, stafi do të përgjigjet së shpejti.`,
        components: [closeRow],
      });

      return interaction.reply({
        content: `Ticket-i u hap: ${ticketChannel}`,
        ephemeral: true,
      });
    }

    if (interaction.customId === "close_ticket") {
      await interaction.reply("Duke mbyllur ticket-in...");
      setTimeout(() => {
        interaction.channel.delete().catch(() => {});
      }, 1500);
      return;
    }

    // 2) Hap Modal-in e Konfigurimit të Scrim-it
    if (interaction.customId === "scrim_cfg_modal") {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
        return interaction.reply({ content: "Nuk ke leje për këtë veprim.", ephemeral: true });
      }

      const cfg = loadConfig();

      const modal = new ModalBuilder()
        .setCustomId("modal_scrim_config")
        .setTitle("Konfiguro Scrim & Rolin");

      const titleInput = new TextInputBuilder()
        .setCustomId("cfg_title")
        .setLabel("Emri i Scrim-it")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.title || "Scrims")
        .setRequired(true);

      const slotsInput = new TextInputBuilder()
        .setCustomId("cfg_slots")
        .setLabel("Numri maksimal i vendeve (p.sh. 16)")
        .setStyle(TextInputStyle.Short)
        .setValue(String(cfg.maxSlots || 16))
        .setRequired(true);

      const roleInput = new TextInputBuilder()
        .setCustomId("cfg_role_id")
        .setLabel("ID e Rolit pas pranimit")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.roleId || "")
        .setPlaceholder("Ngjit Role ID (p.sh. 123456789012345678)")
        .setRequired(true);

      const channelInput = new TextInputBuilder()
        .setCustomId("cfg_staff_channel")
        .setLabel("ID e Kanalit të stafit (opsionale)")
        .setStyle(TextInputStyle.Short)
        .setValue(cfg.staffChannelId || "")
        .setPlaceholder("Lëre bosh për kanalin aktual")
        .setRequired(false);

      modal.addComponents(
        new ActionRowBuilder().addComponents(titleInput),
        new ActionRowBuilder().addComponents(slotsInput),
        new ActionRowBuilder().addComponents(roleInput),
        new ActionRowBuilder().addComponents(channelInput)
      );

      return interaction.showModal(modal);
    }

    // 3) Hap / Mbyll Scrim-in
    if (interaction.customId === "scrim_toggle") {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
        return interaction.reply({ content: "Nuk ke leje për këtë veprim.", ephemeral: true });
      }

      const cfg = loadConfig();
      cfg.enabled = !cfg.enabled;
      saveConfig(cfg);

      await interaction.update({
        embeds: [buildConfigEmbed(cfg)],
        components: buildConfigRows(cfg),
      });
      return;
    }

    // 4) Reseto Slots
    if (interaction.customId === "scrim_reset_slots") {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
        return interaction.reply({ content: "Nuk ke leje për këtë veprim.", ephemeral: true });
      }

      const cfg = loadConfig();
      cfg.acceptedCount = 0;
      saveConfig(cfg);

      await interaction.update({
        embeds: [buildConfigEmbed(cfg)],
        components: buildConfigRows(cfg),
      });
      return;
    }

    // 5) Hap Modal-in e Aplikimit për Scrim
    if (interaction.customId === "scrim_apply_modal") {
      const cfg = loadConfig();

      if (!cfg.enabled || cfg.acceptedCount >= cfg.maxSlots) {
        return interaction.reply({
          content: "Aplikimet për këtë scrim janë të mbyllura ose plotësuar.",
          ephemeral: true,
        });
      }

      const modal = new ModalBuilder()
        .setCustomId("modal_scrim_apply")
        .setTitle(`Aplikim — ${cfg.title}`);

      const teamInput = new TextInputBuilder()
        .setCustomId("apply_team")
        .setLabel("Emri i Ekipit / Lojtarit")
        .setStyle(TextInputStyle.Short)
        .setPlaceholder("p.sh. Team ETR")
        .setRequired(true);

      const rosterInput = new TextInputBuilder()
        .setCustomId("apply_roster")
        .setLabel("Anëtarët / ID-të në lojë")
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder("Shkruaj anëtarët ose ID-të...")
        .setRequired(true);

      modal.addComponents(
        new ActionRowBuilder().addComponents(teamInput),
        new ActionRowBuilder().addComponents(rosterInput)
      );

      return interaction.showModal(modal);
    }

    // 6) Prano ose Refuzo aplikimin (format: scrim_accept_<userId> ose scrim_deny_<userId>)
    if (
      interaction.customId.startsWith("scrim_accept_") ||
      interaction.customId.startsWith("scrim_deny_")
    ) {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
        return interaction.reply({
          content: "Vetëm stafi me leje `Manage Server` mund të pranojë ose refuzojë aplikime.",
          ephemeral: true,
        });
      }

      const isAccept = interaction.customId.startsWith("scrim_accept_");
      const applicantId = interaction.customId.split("_")[2];
      const cfg = loadConfig();

      const member = await interaction.guild.members.fetch(applicantId).catch(() => null);

      if (!isAccept) {
        const deniedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
          .setColor(0xef4444)
          .addFields({ name: "Vendimi", value: `❌ Refuzuar nga ${interaction.user}` });

        return interaction.update({ embeds: [deniedEmbed], components: [] });
      }

      if (cfg.acceptedCount >= cfg.maxSlots) {
        return interaction.reply({
          content: `Vendet janë plotësuar (${cfg.acceptedCount}/${cfg.maxSlots}).`,
          ephemeral: true,
        });
      }

      let roleStatus = "Nuk kishte rol të konfiguruar.";
      if (cfg.roleId) {
        const role = interaction.guild.roles.cache.get(cfg.roleId);
        if (!role) {
          return interaction.reply({
            content: `Roli me ID \`${cfg.roleId}\` nuk u gjet në server. Kontrollo \`!scrim-setup\`.`,
            ephemeral: true,
          });
        }

        if (!member) {
          return interaction.reply({
            content: "Aplikuesi nuk u gjet në server.",
            ephemeral: true,
          });
        }

        try {
          await member.roles.add(role);
          roleStatus = `U dha roli ${role}`;
        } catch (err) {
          return interaction.reply({
            content:
              "Nuk munda t'i jap rolin. Kontrollo që roli i botit në **Server Settings -> Roles** të jetë **më lart** se roli që po jep.",
            ephemeral: true,
          });
        }
      }

      cfg.acceptedCount += 1;
      saveConfig(cfg);

      const acceptedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
        .setColor(0x10b981)
        .addFields({
          name: "Vendimi",
          value: `✅ Pranuar nga ${interaction.user} (${roleStatus}) — Slots: **${cfg.acceptedCount}/${cfg.maxSlots}**`,
        });

      await interaction.update({ embeds: [acceptedEmbed], components: [] });

      if (member) {
        await member
          .send(`🎉 Aplikimi yt për **${cfg.title}** u pranua! ${roleStatus}`)
          .catch(() => {});
      }
      return;
    }
  }

  // --- MODAL SUBMIT ---
  if (interaction.isModalSubmit()) {
    // 1) Ruajtja e konfigurimit të scrim-it
    if (interaction.customId === "modal_scrim_config") {
      const title = interaction.fields.getTextInputValue("cfg_title").trim();
      const slotsRaw = parseInt(interaction.fields.getTextInputValue("cfg_slots").trim(), 10);
      const roleId = interaction.fields.getTextInputValue("cfg_role_id").trim();
      const staffChannelId = interaction.fields.getTextInputValue("cfg_staff_channel").trim();

      if (isNaN(slotsRaw) || slotsRaw < 1 || slotsRaw > 200) {
        return interaction.reply({
          content: "Numri i vendeve duhet të jetë mes **1** dhe **200**.",
          ephemeral: true,
        });
      }

      const cfg = loadConfig();
      cfg.title = title || "Scrims";
      cfg.maxSlots = slotsRaw;
      cfg.roleId = roleId;
      cfg.staffChannelId = staffChannelId;
      saveConfig(cfg);

      if (interaction.message) {
        await interaction.message
          .edit({
            embeds: [buildConfigEmbed(cfg)],
            components: buildConfigRows(cfg),
          })
          .catch(() => {});
      }

      return interaction.reply({
        content: "✅ Konfigurimi i scrim-it u ruajt me sukses!",
        ephemeral: true,
      });
    }

    // 2) Dërgimi i aplikimit te stafi
    if (interaction.customId === "modal_scrim_apply") {
      const cfg = loadConfig();
      const teamName = interaction.fields.getTextInputValue("apply_team").trim();
      const roster = interaction.fields.getTextInputValue("apply_roster").trim();

      const targetChannel =
        (cfg.staffChannelId && interaction.guild.channels.cache.get(cfg.staffChannelId)) ||
        interaction.channel;

      const appEmbed = new EmbedBuilder()
        .setTitle(`📋 Aplikim i Ri — ${cfg.title}`)
        .addFields(
          { name: "Ekipi / Lojtari", value: `**${teamName}**`, inline: true },
          { name: "Aplikuesi", value: `${interaction.user} (\`${interaction.user.id}\`)`, inline: true },
          { name: "Anëtarët / ID-të", value: roster, inline: false }
        )
        .setColor(0xf59e0b)
        .setTimestamp();

      const decisionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`scrim_accept_${interaction.user.id}`)
          .setLabel("Prano & Jep Rolin")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`scrim_deny_${interaction.user.id}`)
          .setLabel("Refuzo")
          .setStyle(ButtonStyle.Danger)
      );

      await targetChannel.send({ embeds: [appEmbed], components: [decisionRow] });

      return interaction.reply({
        content: "✅ Aplikimi yt u dërgua te stafi. Do të njoftohesh sapo të merret vendimi.",
        ephemeral: true,
      });
    }
  }
});

// Server i thjeshtë HTTP që Render ta mbajë Web Service aktiv
http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ETR-Bot është aktiv!");
  })
  .listen(process.env.PORT || 3000, () => {
    console.log(`HTTP server duke dëgjuar në portën ${process.env.PORT || 3000}`);
  });

client.login(process.env.DISCORD_TOKEN);

